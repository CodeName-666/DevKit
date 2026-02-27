import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getConfig, renderConfigTemplate } from "./config/runtime.js";
import { DEFAULTS, type PipelineConfig } from "./defaults.js";
import { buildImplPrompt, buildPlanPrompt } from "./prompt.js";
import { createRunDir } from "./runDir.js";
import { runSubprocess, type SubprocessResult } from "./subprocess.js";

export type PipelineResult = {
  success: boolean;
  runId: string;
  planPath: string;
  error?: string;
};

function buildClaudeArgs(config: PipelineConfig): string[] {
  const args = ["-p", "--allowedTools", config.claude.allowedTools, "--output-format", config.claude.outputFormat, "--max-turns", String(config.claude.maxTurns)];

  if (!config.claude.sessionPersistence) {
    args.push("--no-session-persistence");
  }

  return args;
}

function buildClaudeCommandLine(config: PipelineConfig): string {
  return `claude ${buildClaudeArgs(config).join(" ")}`;
}

type CliRuntime = "native" | "windows-cmd";

function resolveCliRuntime(): CliRuntime {
  return (
    process.platform === "win32" ||
    (process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME))
  )
    ? "windows-cmd"
    : "native";
}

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

async function runClaudePlanningStep(
  planPrompt: string,
  cwd: string,
  config: PipelineConfig,
  runtime: CliRuntime
): Promise<SubprocessResult> {
  if (runtime === "windows-cmd") {
    return runSubprocess({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", buildClaudeCommandLine(config)],
      cwd,
      stdin: planPrompt
    });
  }

  return runSubprocess({
    command: "claude",
    args: buildClaudeArgs(config),
    cwd,
    stdin: planPrompt
  });
}

function buildCodexArgs(config: PipelineConfig): string[] {
  const args = ["exec", "-"];

  if (config.codex.bypassApprovals) {
    args.push("--dangerously-bypass-approvals-and-sandbox");
  }

  return args;
}

function buildCodexCommandLine(config: PipelineConfig): string {
  return `codex ${buildCodexArgs(config).join(" ")}`;
}

async function runCodexImplementationStep(
  implPrompt: string,
  cwd: string,
  config: PipelineConfig,
  runtime: CliRuntime
): Promise<SubprocessResult> {
  if (runtime === "windows-cmd") {
    return runSubprocess({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", buildCodexCommandLine(config)],
      cwd,
      stdin: implPrompt
    });
  }

  return runSubprocess({
    command: "codex",
    args: buildCodexArgs(config),
    cwd,
    stdin: implPrompt
  });
}

function formatStepError(stepName: string, result: SubprocessResult): string {
  const errors = getConfig().messages.pipeline.errors;
  const details = result.stderr.trim() || result.stdout.trim() || errors.noOutput;
  return renderConfigTemplate(errors.stepFailed, { stepName, exitCode: result.exitCode, details });
}

function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return `${seconds}s`;
}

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

export async function runPipeline(
  task: string,
  cwd: string,
  config: PipelineConfig = DEFAULTS,
  onStatus?: (msg: string) => void
): Promise<PipelineResult> {
  const pipelineMessages = getConfig().messages.pipeline;
  const statusMessages = pipelineMessages.status;
  const errorMessages = pipelineMessages.errors;
  const runDir = createRunDir(cwd);
  onStatus?.(renderConfigTemplate(statusMessages.runStarted, { runId: runDir.id }));

  try {
    writeFileSync(runDir.configPath, JSON.stringify(config, null, 2), "utf8");
    const claudeRuntime = resolveCliRuntime();
    const claudePlanPath = adaptPathForRuntime(runDir.planPath, claudeRuntime);
    const planPrompt = buildPlanPrompt({ task, planPath: claudePlanPath });
    onStatus?.(statusMessages.step1);
    const claudeStart = Date.now();
    const claudeResult = await runClaudePlanningStep(
      planPrompt,
      cwd,
      config,
      claudeRuntime
    );
    const claudeDuration = formatDuration(Date.now() - claudeStart);
    writeFileSync(runDir.claudeStdoutPath, claudeResult.stdout, "utf8");
    writeFileSync(runDir.claudeStderrPath, claudeResult.stderr, "utf8");

    if (claudeResult.exitCode !== 0) {
      onStatus?.(renderConfigTemplate(errorMessages.claudeFailedStatus, { duration: claudeDuration, exitCode: claudeResult.exitCode, details: firstStatusLine(claudeResult) }));
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: formatStepError("Claude Code", claudeResult)
      };
    }

    if (!existsSync(runDir.planPath)) {
      onStatus?.(renderConfigTemplate(errorMessages.noPlanCreatedStatus, { duration: claudeDuration }));
      const summary = firstStatusLine({
        exitCode: 0,
        stdout: claudeResult.stdout,
        stderr: ""
      });
      const details = summary === "" ? "" : ` Claude-Ausgabe: ${summary}`;
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: renderConfigTemplate(errorMessages.noPlanCreated, { planPath: runDir.planPath, claudeStdoutPath: runDir.claudeStdoutPath, claudeStderrPath: runDir.claudeStderrPath, details })
      };
    }

    onStatus?.(renderConfigTemplate(statusMessages.claudeComplete, { duration: claudeDuration }));
    const codexRuntime = resolveCliRuntime();
    const codexPlanPath = adaptPathForRuntime(runDir.planPath, codexRuntime);
    const implPrompt = buildImplPrompt({ planPath: codexPlanPath });
    onStatus?.(statusMessages.step2);
    const gitStatusBefore = await readGitStatusSnapshot(cwd);
    const codexStart = Date.now();
    const codexResult = await runCodexImplementationStep(
      implPrompt,
      cwd,
      config,
      codexRuntime
    );
    const codexDuration = formatDuration(Date.now() - codexStart);
    writeFileSync(runDir.codexStdoutPath, codexResult.stdout, "utf8");
    writeFileSync(runDir.codexStderrPath, codexResult.stderr, "utf8");

    if (codexResult.exitCode !== 0) {
      onStatus?.(renderConfigTemplate(errorMessages.codexFailedStatus, { duration: codexDuration, exitCode: codexResult.exitCode, details: firstStatusLine(codexResult) }));
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: renderConfigTemplate(errorMessages.codexFailed, { exitCode: codexResult.exitCode, details: firstStatusLine(codexResult), codexStdoutPath: runDir.codexStdoutPath, codexStderrPath: runDir.codexStderrPath })
      };
    }

    const gitStatusAfter = await readGitStatusSnapshot(cwd);
    if (
      gitStatusBefore !== null &&
      gitStatusAfter !== null &&
      gitStatusBefore === gitStatusAfter
    ) {
      onStatus?.(renderConfigTemplate(statusMessages.codexNoChanges, { duration: codexDuration }));
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: renderConfigTemplate(errorMessages.codexNoChanges, { codexStdoutPath: runDir.codexStdoutPath, codexStderrPath: runDir.codexStderrPath })
      };
    }

    onStatus?.(renderConfigTemplate(statusMessages.codexComplete, { duration: codexDuration }));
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
