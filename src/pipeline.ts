import { existsSync, writeFileSync } from "node:fs";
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
  const args = [
    "-p",
    "--allowedTools",
    config.claude.allowedTools,
    "--output-format",
    config.claude.outputFormat,
    "--max-turns",
    String(config.claude.maxTurns)
  ];

  if (!config.claude.sessionPersistence) {
    args.push("--no-session-persistence");
  }

  return args;
}

function buildClaudeCommandLine(config: PipelineConfig): string {
  return `claude ${buildClaudeArgs(config).join(" ")}`;
}

function shouldUseWindowsCliBridge(): boolean {
  return process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME);
}

async function runClaudePlanningStep(
  planPrompt: string,
  cwd: string,
  config: PipelineConfig
): Promise<SubprocessResult> {
  if (shouldUseWindowsCliBridge()) {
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
  const args = [
    "exec",
    "-"
  ];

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
  config: PipelineConfig
): Promise<SubprocessResult> {
  if (shouldUseWindowsCliBridge()) {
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
  const details = result.stderr.trim() || result.stdout.trim() || "kein output";
  return `${stepName} fehlgeschlagen (exit ${result.exitCode}): ${details}`;
}

export async function runPipeline(
  task: string,
  cwd: string,
  config: PipelineConfig = DEFAULTS
): Promise<PipelineResult> {
  const runDir = createRunDir(cwd);

  try {
    writeFileSync(runDir.configPath, JSON.stringify(config, null, 2), "utf8");
    const planPrompt = buildPlanPrompt({ task, planPath: runDir.planPath });
    const claudeResult = await runClaudePlanningStep(planPrompt, cwd, config);

    if (claudeResult.exitCode !== 0) {
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: formatStepError("Claude Code", claudeResult)
      };
    }

    if (!existsSync(runDir.planPath)) {
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: `Claude Code hat keine plan.md erzeugt: ${runDir.planPath}`
      };
    }

    const implPrompt = buildImplPrompt({ planPath: runDir.planPath });
    const codexResult = await runCodexImplementationStep(implPrompt, cwd, config);

    if (codexResult.exitCode !== 0) {
      return {
        success: false,
        runId: runDir.id,
        planPath: runDir.planPath,
        error: formatStepError("Codex CLI", codexResult)
      };
    }

    return {
      success: true,
      runId: runDir.id,
      planPath: runDir.planPath
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unbekannter Fehler";

    return {
      success: false,
      runId: runDir.id,
      planPath: runDir.planPath,
      error: `Pipeline abgebrochen: ${message}`
    };
  }
}
