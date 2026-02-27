import { existsSync } from "node:fs";
import { buildImplPrompt, buildPlanPrompt } from "./prompt.js";
import { createRunDir } from "./runDir.js";
import { runSubprocess, type SubprocessResult } from "./subprocess.js";

export type PipelineResult = {
  success: boolean;
  runId: string;
  planPath: string;
  error?: string;
};

function buildClaudeArgs(): string[] {
  return [
    "-p",
    "--allowedTools",
    "Write,Read,Edit,Bash",
    "--output-format",
    "json",
    "--max-turns",
    "10",
    "--no-session-persistence"
  ];
}

function buildClaudeCommandLine(): string {
  return `claude ${buildClaudeArgs().join(" ")}`;
}

function shouldUseWindowsCliBridge(): boolean {
  return process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME);
}

async function runClaudePlanningStep(
  planPrompt: string,
  cwd: string
): Promise<SubprocessResult> {
  if (shouldUseWindowsCliBridge()) {
    return runSubprocess({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", buildClaudeCommandLine()],
      cwd,
      stdin: planPrompt
    });
  }

  return runSubprocess({
    command: "claude",
    args: buildClaudeArgs(),
    cwd,
    stdin: planPrompt
  });
}

function buildCodexArgs(): string[] {
  return [
    "exec",
    "-",
    "--dangerously-bypass-approvals-and-sandbox"
  ];
}

function buildCodexCommandLine(): string {
  return `codex ${buildCodexArgs().join(" ")}`;
}

async function runCodexImplementationStep(
  implPrompt: string,
  cwd: string
): Promise<SubprocessResult> {
  if (shouldUseWindowsCliBridge()) {
    return runSubprocess({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", buildCodexCommandLine()],
      cwd,
      stdin: implPrompt
    });
  }

  return runSubprocess({
    command: "codex",
    args: buildCodexArgs(),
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
  cwd: string
): Promise<PipelineResult> {
  const runDir = createRunDir(cwd);

  try {
    const planPrompt = buildPlanPrompt({ task, planPath: runDir.planPath });
    const claudeResult = await runClaudePlanningStep(planPrompt, cwd);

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
    const codexResult = await runCodexImplementationStep(implPrompt, cwd);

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
