/**
 * @fileoverview Pipeline orchestration for plan and implementation runs.
 *
 * The pipeline coordinates agent execution, captures output, and reports
 * status updates to callers via an optional callback.
 *
 * @module pipeline
 * @packageDocumentation
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAgent } from "./agents/index.js";
import { getConfig, renderConfigTemplate } from "./config/runtime.js";
import type { PipelineConfig } from "./config/types.js";
import { createRunDir } from "./runDir.js";
import { runSubprocess, type SubprocessResult } from "./subprocess.js";

/**
 * Outcome of a pipeline run.
 */
export type PipelineResult = {
  /** Whether the run completed successfully. */
  success: boolean;
  /** Run identifier used for directory naming. */
  runId: string;
  /** Path to the generated plan file. */
  planPath: string;
  /** Optional error message when a run fails. */
  error?: string;
};

/**
 * Runtime mode for CLI invocation.
 */
export type CliRuntime = "native" | "windows-cmd";

/**
 * Detects whether CLI commands should run via cmd.exe.
 */
function resolveCliRuntime(): CliRuntime {
  return (
    process.platform === "win32" ||
    (process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME))
  )
    ? "windows-cmd"
    : "native";
}

/**
 * Adapts paths for Windows command shells (including WSL path mapping).
 */
function adaptPathForRuntime(filePath: string, runtime: CliRuntime): string {
  if (runtime !== "windows-cmd") {
    return filePath;
  }

  if (/^[A-Za-z]:[\\/]/.test(filePath)) {
    return filePath;
  }

  const mappedPath = /^\/mnt\/([A-Za-z])\/(.*)$/.exec(filePath);
  if (!mappedPath) {
    return filePath;
  }

  const [, driveMatch, restMatch] = mappedPath;
  if (!driveMatch || restMatch === undefined) {
    return filePath;
  }

  const drive = driveMatch.toUpperCase();
  const rest = restMatch.replace(/\//g, "\\");
  return `${drive}:\\${rest}`;
}

/**
 * Builds a pipeline error message from a failed agent step.
 */
function formatStepError(agent: string, result: SubprocessResult): string {
  const errors = getConfig().messages.pipeline.errors;
  const details = result.stderr.trim() || result.stdout.trim() || errors.noOutput;
  return renderConfigTemplate(errors.stepFailed, { agent, exitCode: result.exitCode, details });
}

function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return `${seconds}s`;
}

/**
 * Extracts the first readable status line from agent output.
 */
function firstStatusLine(result: SubprocessResult): string {
  const noOutput = getConfig().messages.pipeline.errors.noOutput;
  const content = result.stderr.trim() || result.stdout.trim();
  if (content === "") {
    return noOutput;
  }

  const firstLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== "");

  return (firstLine ?? noOutput).slice(0, 240);
}

function buildPlanPrompt(task: string, planPath: string): string {
  const planConfig = getConfig().prompts.plan;
  return renderConfigTemplate(planConfig.template, {
    task,
    planPath,
    sections: planConfig.defaultSections ?? []
  });
}

function buildImplPrompt(planPath: string): string {
  return renderConfigTemplate(getConfig().prompts.impl.template, { planPath });
}

/**
 * Emits streaming agent output lines to the status callback.
 */
function emitLiveAgentOutput(
  agent: string,
  stream: "stdout" | "stderr",
  chunk: string,
  onStatus?: (msg: string) => void
): void {
  if (!onStatus) {
    return;
  }

  const lines = chunk
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

  lines.forEach((line) => {
    onStatus(`[${agent} ${stream}] ${line}`);
  });
}

/**
 * Reads a snapshot of git status to detect no-op implementations.
 */
async function readGitStatusSnapshot(cwd: string): Promise<string | null> {
  if (!existsSync(join(cwd, ".git"))) {
    return null;
  }

  const result = await runSubprocess({
    command: "git",
    args: ["status", "--porcelain", "--untracked-files=all"],
    cwd
  });

  if (result.exitCode !== 0) {
    return null;
  }

  return result.stdout;
}

/**
 * Runs the full DevKit pipeline: plan first, then implementation.
 *
 * @param task - Task description to plan and implement.
 * @param cwd - Working directory for the run.
 * @param config - Optional pipeline configuration overrides.
 * @param onStatus - Optional status callback for live updates.
 * @returns The pipeline result containing run metadata and success state.
 */
export async function runPipeline(
  task: string,
  cwd: string,
  config?: PipelineConfig,
  onStatus?: (msg: string) => void
): Promise<PipelineResult> {
  const pipelineMessages = getConfig().messages.pipeline;
  const statusMessages = pipelineMessages.status;
  const errorMessages = pipelineMessages.errors;
  const resolvedConfig = config ?? { roles: getConfig().defaults.roles };
  const runDir = createRunDir(cwd);
  onStatus?.(renderConfigTemplate(statusMessages.runStarted, { runId: runDir.id }));

  try {
    writeFileSync(runDir.configPath, JSON.stringify(resolvedConfig, null, 2), "utf8");
    const planner = createAgent(resolvedConfig.roles.planner);
    const implementer = createAgent(resolvedConfig.roles.implementer);
    const plannerRuntime = resolveCliRuntime();
    const plannerPlanPath = adaptPathForRuntime(runDir.planPath, plannerRuntime);
    const planPrompt = buildPlanPrompt(task, plannerPlanPath);
    onStatus?.(renderConfigTemplate(statusMessages.step1, { agent: planner.type }));
    const plannerStart = Date.now();
    const plannerResult = await planner.run({
      cwd,
      input: planPrompt,
      runtime: plannerRuntime
    });
    const plannerDuration = formatDuration(Date.now() - plannerStart);
    writeFileSync(runDir.plannerStdoutPath, plannerResult.stdout, "utf8");
    writeFileSync(runDir.plannerStderrPath, plannerResult.stderr, "utf8");

    if (plannerResult.exitCode !== 0) {
      onStatus?.(renderConfigTemplate(errorMessages.plannerFailedStatus, { agent: planner.type, duration: plannerDuration, exitCode: plannerResult.exitCode, details: firstStatusLine(plannerResult) }));
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: formatStepError(planner.type, plannerResult)
      };
    }

    if (!existsSync(runDir.planPath)) {
      onStatus?.(renderConfigTemplate(errorMessages.noPlanCreatedStatus, { agent: planner.type, duration: plannerDuration }));
      const summary = firstStatusLine({
        exitCode: 0,
        stdout: plannerResult.stdout,
        stderr: ""
      });
      const details = summary === "" ? "" : ` ${planner.type}-Ausgabe: ${summary}`;
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: renderConfigTemplate(errorMessages.noPlanCreated, { agent: planner.type, planPath: runDir.planPath, plannerStdoutPath: runDir.plannerStdoutPath, plannerStderrPath: runDir.plannerStderrPath, details })
      };
    }

    onStatus?.(renderConfigTemplate(statusMessages.plannerComplete, { agent: planner.type, duration: plannerDuration }));
    const implementerRuntime = resolveCliRuntime();
    const implementerPlanPath = adaptPathForRuntime(runDir.planPath, implementerRuntime);
    const implPrompt = buildImplPrompt(implementerPlanPath);
    onStatus?.(renderConfigTemplate(statusMessages.step2, { agent: implementer.type }));
    const gitStatusBefore = await readGitStatusSnapshot(cwd);
    const implementerStart = Date.now();
    const implementerResult = await implementer.run({
      cwd,
      input: implPrompt,
      runtime: implementerRuntime,
      onStdoutChunk: (chunk) => {
        if (implementer.type === "codex") {
          emitLiveAgentOutput("codex", "stdout", chunk, onStatus);
        }
      },
      onStderrChunk: (chunk) => {
        if (implementer.type === "codex") {
          emitLiveAgentOutput("codex", "stderr", chunk, onStatus);
        }
      }
    });
    const implementerDuration = formatDuration(Date.now() - implementerStart);
    writeFileSync(runDir.implementerStdoutPath, implementerResult.stdout, "utf8");
    writeFileSync(runDir.implementerStderrPath, implementerResult.stderr, "utf8");

    if (implementerResult.exitCode !== 0) {
      onStatus?.(renderConfigTemplate(errorMessages.implementerFailedStatus, { agent: implementer.type, duration: implementerDuration, exitCode: implementerResult.exitCode, details: firstStatusLine(implementerResult) }));
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: renderConfigTemplate(errorMessages.implementerFailed, { agent: implementer.type, exitCode: implementerResult.exitCode, details: firstStatusLine(implementerResult), implementerStdoutPath: runDir.implementerStdoutPath, implementerStderrPath: runDir.implementerStderrPath })
      };
    }

    const gitStatusAfter = await readGitStatusSnapshot(cwd);
    if (
      gitStatusBefore !== null &&
      gitStatusAfter !== null &&
      gitStatusBefore === gitStatusAfter
    ) {
      onStatus?.(renderConfigTemplate(statusMessages.implementerNoChanges, { agent: implementer.type, duration: implementerDuration }));
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: renderConfigTemplate(errorMessages.implementerNoChanges, { agent: implementer.type, implementerStdoutPath: runDir.implementerStdoutPath, implementerStderrPath: runDir.implementerStderrPath })
      };
    }

    onStatus?.(renderConfigTemplate(statusMessages.implementerComplete, { agent: implementer.type, duration: implementerDuration }));
    onStatus?.(renderConfigTemplate(statusMessages.runSuccess, { planPath: runDir.planPath }));
    return {
      success: true,
      runId: runDir.id,
      planPath: runDir.planPath
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unbekannter Fehler";
    onStatus?.(renderConfigTemplate(errorMessages.pipelineAbortedStatus, { message }));

    return {
      success: false,
      runId: runDir.id,
      planPath: runDir.planPath,
      error: renderConfigTemplate(errorMessages.pipelineAborted, { message })
    };
  }
}
