/**
 * @fileoverview Architecture behavior tests for the pipeline.
 *
 * Tests cover:
 * - Sequential planner then implementer execution
 * - Early abort when planning fails
 * - Normal mode keeps plan.md as the sole handoff
 * - Structured mode passes both plan.md and refinement.json
 *
 * @see {@link ../../src/pipeline.js} for implementation
 */
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { runPipeline } from "../../src/pipeline.js";
import { runSubprocess } from "../../src/subprocess.js";

vi.mock("../../src/subprocess.js", () => ({
  runSubprocess: vi.fn()
}));

const runSubprocessMock = vi.mocked(runSubprocess);

function latestPlanPath(cwd: string): string {
  const runRoot = join(cwd, ".agent", "run");
  const runIds = readdirSync(runRoot).sort();
  const runId = runIds.at(-1);

  if (!runId) {
    throw new Error("Kein Run-Verzeichnis gefunden");
  }

  return join(runRoot, runId, "plan.md");
}

function latestRefinementPath(cwd: string): string {
  const runRoot = join(cwd, ".agent", "run");
  const runIds = readdirSync(runRoot).sort();
  const runId = runIds.at(-1);

  if (!runId) {
    throw new Error("Kein Run-Verzeichnis gefunden");
  }

  return join(runRoot, runId, "refinement.json");
}

function isClaudeInvocation(command: string, args: string[]): boolean {
  return (
    command === "claude" ||
    (command === "cmd.exe" && args.some((arg) => arg.includes("claude -p")))
  );
}

function isCodexInvocation(command: string, args: string[]): boolean {
  return (
    command === "codex" ||
    (command === "cmd.exe" &&
      args.some((arg) => arg.includes("codex") && arg.includes("exec")))
  );
}

function isGitMetaCall(command: string, args: string[]): boolean {
  return command === "git" && (args.includes("--show-toplevel") || (args[0] === "rev-parse" && args[1] === "HEAD"));
}

function toWindowsPath(path: string): string {
  const mappedPath = /^\/mnt\/([A-Za-z])\/(.*)$/.exec(path);
  if (!mappedPath) {
    return path;
  }

  const [, driveMatch, restMatch] = mappedPath;
  if (!driveMatch || restMatch === undefined) {
    return path;
  }

  return `${driveMatch.toUpperCase()}:\\${restMatch.replace(/\//g, "\\")}`;
}

describe("Verhaltens-Tests", () => {
  beforeEach(() => {
    runSubprocessMock.mockReset();
  });

  test("pipeline fuehrt claude vor codex aus (sequentiell)", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-arch-behavior-"));
    const callOrder: string[] = [];

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        const stepName = isClaudeInvocation(options.command, options.args)
          ? "claude"
          : isCodexInvocation(options.command, options.args)
            ? "codex"
            : options.command;
        callOrder.push(stepName);

        if (stepName === "claude") {
          writeFileSync(latestPlanPath(cwd), "# Plan\n");
        }

        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("Implementiere Feature", cwd);

      expect(result.success).toBe(true);
      expect(callOrder).toEqual(["claude", "codex"]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("pipeline bricht bei fehler ab ohne codex zu starten", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-arch-behavior-"));

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        return { exitCode: 11, stdout: "", stderr: "claude failed" };
      });

      const result = await runPipeline("Implementiere Feature", cwd);

      expect(result.success).toBe(false);
      const nonGitCalls = runSubprocessMock.mock.calls
        .map(([call]) => call)
        .filter((call) => !isGitMetaCall(call.command, call.args));
      expect(nonGitCalls).toHaveLength(1);
      const firstCall = nonGitCalls[0];
      expect(firstCall).toBeDefined();
      expect(isClaudeInvocation(firstCall?.command ?? "", firstCall?.args ?? [])).toBe(
        true
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("plan.md ist einzige schnittstelle zwischen agenten", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-arch-behavior-"));
    let codexPrompt = "";
    let codexUsesCmdBridge = false;

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        if (isClaudeInvocation(options.command, options.args)) {
          writeFileSync(latestPlanPath(cwd), "# Plan\n");
        }

        if (isCodexInvocation(options.command, options.args)) {
          codexPrompt = options.stdin ?? options.args[1] ?? "";
          codexUsesCmdBridge = options.command === "cmd.exe";
        }

        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("TASK_ABC", cwd);

      expect(result.success).toBe(true);
      const expectedPlanPath = codexUsesCmdBridge
        ? toWindowsPath(result.planPath)
        : result.planPath;
      expect(codexPrompt).toContain(expectedPlanPath);
      expect(codexPrompt).not.toContain("TASK_ABC");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("structured mode uebergibt plan.md und refinement.json an den implementer", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-arch-behavior-"));
    let codexPrompt = "";
    let codexUsesCmdBridge = false;

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        if (isClaudeInvocation(options.command, options.args)) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              goal: "TASK_ABC",
              vision_alignment: "Passt.",
              architecture_impact: {
                new_files: [],
                modified_files: ["src/pipelinePhases.ts"],
                summary: "Im Budget."
              },
              current_state: "Kein Structured-Handoff.",
              target_state: "Structured-Handoff ist aktiv.",
              resolved_questions: [],
              risks: [],
              acceptance: ["Implementer nutzt refinement.json."],
              tasks: [{ file: "src/pipelinePhases.ts", action: "update", description: "Handoff anpassen." }],
              follow_up: [],
              open_questions: []
            }),
            stderr: ""
          };
        }

        if (isCodexInvocation(options.command, options.args)) {
          codexPrompt = options.stdin ?? options.args[1] ?? "";
          codexUsesCmdBridge = options.command === "cmd.exe";
        }

        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("TASK_ABC", cwd, undefined, undefined, { structured: true });

      expect(result.success).toBe(true);
      const expectedPlanPath = codexUsesCmdBridge ? toWindowsPath(result.planPath) : result.planPath;
      const expectedRefinementPath = codexUsesCmdBridge ? toWindowsPath(latestRefinementPath(cwd)) : latestRefinementPath(cwd);
      expect(codexPrompt).toContain(expectedPlanPath);
      expect(codexPrompt).toContain(expectedRefinementPath);
      expect(codexPrompt).toContain("Wenn plan.md und refinement.json voneinander abweichen");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
