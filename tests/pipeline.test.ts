/**
 * @fileoverview Unit tests for pipeline orchestration.
 *
 * Tests cover:
 * - Run directory creation and persisted artifacts
 * - Failure modes for planner and implementer steps
 * - Custom configuration handling and status callbacks
 *
 * @see {@link ../src/pipeline.js} for implementation
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULTS } from "../src/defaults.js";
import type { PipelineConfig } from "../src/config/types.js";
import { runParallelImplementPhase, runPipeline, runPlanPhase, runResumePhase } from "../src/pipeline.js";
import { resolveRunDir } from "../src/runDir.js";
import { runSubprocess } from "../src/subprocess.js";

vi.mock("../src/subprocess.js", () => ({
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

function latestRunId(cwd: string): string {
  const runRoot = join(cwd, ".agent", "run");
  const runIds = readdirSync(runRoot).sort();
  const runId = runIds.at(-1);

  if (!runId) {
    throw new Error("Kein Run-Verzeichnis gefunden");
  }

  return runId;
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

describe("runPipeline", () => {
  beforeEach(() => {
    runSubprocessMock.mockReset();
  });

  test("runPipeline erstellt Run-Verzeichnis", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isClaudeInvocation(options.command, options.args)) {
          writeFileSync(latestPlanPath(cwd), "# Plan\n");
        }

        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("Implementiere Feature", cwd);
      expect(result.success).toBe(true);
      expect(existsSync(join(cwd, ".agent", "run", result.runId))).toBe(true);
      expect(existsSync(join(cwd, ".agent", "run", result.runId, "config.json"))).toBe(
        true
      );
      expect(
        existsSync(join(cwd, ".agent", "run", result.runId, "planner.stdout"))
      ).toBe(true);
      expect(
        existsSync(join(cwd, ".agent", "run", result.runId, "planner.stderr"))
      ).toBe(true);
      expect(
        existsSync(join(cwd, ".agent", "run", result.runId, "implementer.stdout"))
      ).toBe(true);
      expect(
        existsSync(join(cwd, ".agent", "run", result.runId, "implementer.stderr"))
      ).toBe(true);
      const plannerCall = runSubprocessMock.mock.calls
        .map(([call]) => call)
        .find((call) => isClaudeInvocation(call.command, call.args));
      const plannerArgsText = (plannerCall?.args ?? []).join(" ");
      expect(plannerArgsText).toContain("Write,Read,Edit,Bash,mcp__*");
      expect(plannerArgsText).toContain("--max-turns 50");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline bricht ab wenn Claude Code fehlschlaegt (Exit != 0)", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        return { exitCode: 2, stdout: "", stderr: "kaputt" };
      });

      const result = await runPipeline("Implementiere Feature", cwd);

      expect(result.success).toBe(false);
      expect(result.error).toContain("claude");
      expect(result.error).toContain("fehlgeschlagen");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline bricht ab wenn plan.md nicht existiert nach Claude Code", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        return {
          exitCode: 0,
          stdout: JSON.stringify({
            subtype: "error_max_turns",
            is_error: false,
            result: "Max turns reached before file write"
          }),
          stderr: ""
        };
      });

      const result = await runPipeline("Implementiere Feature", cwd);
      const runId = latestRunId(cwd);

      expect(result.success).toBe(false);
      expect(result.error).toContain("plan.md");
      expect(result.error).toContain("error_max_turns");
      expect(result.error).toContain("Max turns reached");
      expect(
        readFileSync(join(cwd, ".agent", "run", runId, "planner.stdout"), "utf8")
      ).toContain("error_max_turns");
      expect(
        readFileSync(join(cwd, ".agent", "run", runId, "planner.stderr"), "utf8")
      ).toBe("");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline bricht ab wenn Codex fehlschlaegt (Exit != 0)", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        if (isClaudeInvocation(options.command, options.args)) {
          writeFileSync(latestPlanPath(cwd), "# Plan\n");
          return { exitCode: 0, stdout: "", stderr: "" };
        }

        return { exitCode: 3, stdout: "", stderr: "codex kaputt" };
      });

      const result = await runPipeline("Implementiere Feature", cwd);

      expect(result.success).toBe(false);
      expect(result.error).toContain("codex");
      expect(result.error).toContain("fehlgeschlagen");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline bricht ab wenn Codex keine Dateiaenderungen erzeugt", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));
    mkdirSync(join(cwd, ".git"), { recursive: true });
    let gitStatusCalls = 0;

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        if (isClaudeInvocation(options.command, options.args)) {
          writeFileSync(latestPlanPath(cwd), "# Plan\n");
          return { exitCode: 0, stdout: "", stderr: "" };
        }

        if (options.command === "git") {
          gitStatusCalls += 1;
          return { exitCode: 0, stdout: " M src/main.ts\n", stderr: "" };
        }

        if (isCodexInvocation(options.command, options.args)) {
          return { exitCode: 0, stdout: "no diff", stderr: "" };
        }

        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("Implementiere Feature", cwd);
      const runId = latestRunId(cwd);

      expect(result.success).toBe(false);
      expect(result.error).toContain("keine Dateiaenderungen");
      expect(result.error).toContain("implementer.stdout");
      expect(gitStatusCalls).toBe(2);
      expect(
        readFileSync(join(cwd, ".agent", "run", runId, "implementer.stdout"), "utf8")
      ).toContain("no diff");
      expect(
        readFileSync(join(cwd, ".agent", "run", runId, "implementer.stderr"), "utf8")
      ).toBe("");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline gibt success=true bei erfolgreichem Durchlauf", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        if (isClaudeInvocation(options.command, options.args)) {
          writeFileSync(latestPlanPath(cwd), "# Plan\n");
        }

        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("Implementiere Feature", cwd);

      expect(result.success).toBe(true);
      expect(result.runId).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
      expect(result.planPath).toBe(join(cwd, ".agent", "run", result.runId, "plan.md"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPlanPhase speichert structured stdout, rendert plan.md und braucht keine planner-plan.md", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));

    try {
      runSubprocessMock.mockResolvedValue({
        exitCode: 0,
        stdout: JSON.stringify({
          goal: "Config Validation",
          vision_alignment: "Passt zur Vision.",
          architecture_impact: {
            new_files: [],
            modified_files: ["src/config/types.ts"],
            summary: "Bleibt im Budget."
          },
          current_state: "Es gibt noch keinen Structured-Handoff.",
          target_state: "Structured-Handoff ist aktiv.",
          resolved_questions: [],
          risks: ["Prompt driftet."],
          acceptance: ["Structured-Mode erzeugt refinement.json."],
          tasks: [{ file: "src/pipelinePhases.ts", action: "update", description: "Structured-Handoff aktivieren." }],
          follow_up: [],
          open_questions: []
        }),
        stderr: ""
      });

      const result = await runPlanPhase({ task: "Config Validation", cwd, structured: true });
      const runId = latestRunId(cwd);

      expect(result.success).toBe(true);
      expect(result.refinementPath).toBe(join(cwd, ".agent", "run", runId, "refinement.json"));
      expect(readFileSync(latestRefinementPath(cwd), "utf8")).toContain('"goal": "Config Validation"');
      expect(readFileSync(latestPlanPath(cwd), "utf8")).toContain("# Plan: Config Validation");
      expect(readFileSync(latestPlanPath(cwd), "utf8")).toContain("Dieser Structured-Run wird durch `refinement.json` gesteuert.");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline fuehrt structured mode mit refinement.json als detailplan aus", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isClaudeInvocation(options.command, options.args)) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              goal: "Config Validation",
              vision_alignment: "Passt zur Vision.",
              architecture_impact: {
                new_files: [],
                modified_files: ["src/pipelinePhases.ts"],
                summary: "Bleibt im Budget."
              },
              current_state: "Kein Structured-Handoff.",
              target_state: "Implementer liest beide Artefakte.",
              resolved_questions: [],
              risks: [],
              acceptance: ["Implementer bekommt refinement.json."],
              tasks: [{ file: "src/pipelinePhases.ts", action: "update", description: "Handoff anpassen." }],
              follow_up: [],
              open_questions: []
            }),
            stderr: ""
          };
        }

        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("Config Validation", cwd, DEFAULTS, undefined, {
        structured: true
      });

      expect(result.success).toBe(true);
      expect(result.refinementPath).toBe(join(cwd, ".agent", "run", result.runId, "refinement.json"));
      expect(readFileSync(latestRefinementPath(cwd), "utf8")).toContain('"goal": "Config Validation"');
      expect(readFileSync(latestPlanPath(cwd), "utf8")).toContain("## Umsetzungsschritte");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPlanPhase bricht im structured mode bei ungueltigem json ab", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));

    try {
      runSubprocessMock.mockResolvedValue({ exitCode: 0, stdout: "{kaputt", stderr: "" });
      const result = await runPlanPhase({ task: "Config Validation", cwd, structured: true });
      expect(result.success).toBe(false);
      expect(result.error).toContain("Ungueltiges refinement.json");
      expect(existsSync(latestRefinementPath(cwd))).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPlanPhase bricht im structured mode bei fehlenden pflichtfeldern ab", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));

    try {
      runSubprocessMock.mockResolvedValue({ exitCode: 0, stdout: '{"goal":"Config Validation"}', stderr: "" });
      const result = await runPlanPhase({ task: "Config Validation", cwd, structured: true });
      expect(result.success).toBe(false);
      expect(result.error).toContain("Ungueltiges refinement.json");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPlanPhase liest refinement.json aus Datei wenn Agent sie direkt geschrieben hat", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));

    try {
      const refinement = {
        goal: "File-Based Refinement",
        vision_alignment: "",
        architecture_impact: { new_files: [], modified_files: ["src/a.ts"], summary: "" },
        current_state: "",
        target_state: "Agent schreibt Datei direkt.",
        resolved_questions: [],
        risks: [],
        acceptance: ["refinement.json wird vom Agent geschrieben."],
        tasks: [{ file: "src/a.ts", action: "modify", description: "Datei anpassen." }],
        follow_up: [],
        open_questions: []
      };

      runSubprocessMock.mockImplementation(async (options) => {
        if (isClaudeInvocation(options.command, options.args)) {
          // Simuliere: Agent schreibt refinement.json als Datei (statt stdout)
          const runRoot = join(cwd, ".agent", "run");
          const runId = readdirSync(runRoot).sort().at(-1)!;
          writeFileSync(join(runRoot, runId, "refinement.json"), JSON.stringify(refinement), "utf8");
          return { exitCode: 0, stdout: "refinement.json geschrieben.", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPlanPhase({ task: "File-Based Refinement", cwd, structured: true });

      expect(result.success).toBe(true);
      expect(readFileSync(latestRefinementPath(cwd), "utf8")).toContain('"goal": "File-Based Refinement"');
      expect(readFileSync(latestPlanPath(cwd), "utf8")).toContain("# Plan: File-Based Refinement");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline nutzt uebergebene custom-config", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));
    const config: PipelineConfig = {
      roles: {
        planner: {
          type: "claude",
          allowedTools: "Read,Write",
          outputFormat: "json",
          sessionPersistence: true
        },
        implementer: {
          type: "codex",
          bypassApprovals: false
        },
        reviewer: {
          type: "claude",
          allowedTools: "Read,Bash",
          outputFormat: "json",
          sessionPersistence: false
        }
      }
    };

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isClaudeInvocation(options.command, options.args)) {
          writeFileSync(latestPlanPath(cwd), "# Plan\n");
        }

        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("Implementiere Feature", cwd, config);

      expect(result.success).toBe(true);

      const nonGitCalls = runSubprocessMock.mock.calls
        .map(([call]) => call)
        .filter((call) => !isGitMetaCall(call.command, call.args));
      const firstCall = nonGitCalls[0];
      const secondCall = nonGitCalls[1];
      const firstArgsText = (firstCall?.args ?? []).join(" ");
      const secondArgsText = (secondCall?.args ?? []).join(" ");
      expect(firstArgsText).toContain("Read,Write");
      expect(firstArgsText).not.toContain("--max-turns");
      expect(firstArgsText).not.toContain("--no-session-persistence");
      expect(secondArgsText).not.toContain("--dangerously-bypass-approvals-and-sandbox");

      const persistedConfig = JSON.parse(
        readFileSync(
          join(cwd, ".agent", "run", latestRunId(cwd), "config.json"),
          "utf8"
        )
      ) as PipelineConfig;
      expect(persistedConfig).toEqual(config);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline ruft onStatus mit Fortschrittsmeldungen auf", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));
    const messages: string[] = [];

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        if (isClaudeInvocation(options.command, options.args)) {
          writeFileSync(latestPlanPath(cwd), "# Plan\n");
        }

        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("Implementiere Feature", cwd, DEFAULTS, (msg) => {
        messages.push(msg);
      });

      expect(result.success).toBe(true);
      expect(messages.length).toBeGreaterThanOrEqual(6);
      expect(messages.some((msg) => msg.includes("Run gestartet"))).toBe(true);
      expect(messages.some((msg) => msg.includes("Schritt 1/2"))).toBe(true);
      expect(messages.some((msg) => msg.includes("Planung abgeschlossen"))).toBe(true);
      expect(messages.some((msg) => msg.includes("Schritt 2/2"))).toBe(true);
      expect(messages.some((msg) => msg.includes("Implementierung abgeschlossen"))).toBe(
        true
      );
      expect(messages.at(-1)).toContain("Run erfolgreich");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline meldet Fehler via onStatus", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));
    const messages: string[] = [];

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) {
          return { exitCode: 0, stdout: cwd, stderr: "" };
        }

        return {
          exitCode: 1,
          stdout: "",
          stderr: "model rate limit exceeded\nweitere details"
        };
      });

      const result = await runPipeline("Implementiere Feature", cwd, DEFAULTS, (msg) => {
        messages.push(msg);
      });

      expect(result.success).toBe(false);
      expect(messages.some((msg) => msg.includes("fehlgeschlagen"))).toBe(true);
      expect(messages.some((msg) => msg.includes("exit 1"))).toBe(true);
      expect(messages.some((msg) => msg.includes("model rate limit exceeded"))).toBe(
        true
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline zeigt im verbose-modus rohen Agent-Output", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));
    const messages: string[] = [];

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isClaudeInvocation(options.command, options.args)) {
          writeFileSync(latestPlanPath(cwd), "# Plan\n");
          options.onStdoutChunk?.("Ich analysiere die Aufgabe\n");
          return { exitCode: 0, stdout: "ok", stderr: "" };
        }
        if (isCodexInvocation(options.command, options.args)) {
          options.onStdoutChunk?.("Tool: edit_file src/main.ts\n");
          return { exitCode: 0, stdout: "ok", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("Implementiere Feature", cwd, DEFAULTS, (msg) => {
        messages.push(msg);
      }, { verbose: true });

      expect(result.success).toBe(true);
      expect(messages.some((msg) => msg.includes("[claude stdout] Ich analysiere die Aufgabe"))).toBe(true);
      expect(messages.some((msg) => msg.includes("[codex stdout] Tool: edit_file src/main.ts"))).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runPipeline zeigt im compact-modus nur relevante Datei-Events", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-pipeline-"));
    const messages: string[] = [];

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isClaudeInvocation(options.command, options.args)) {
          writeFileSync(latestPlanPath(cwd), "# Plan\n");
          options.onStdoutChunk?.("Ich analysiere die Aufgabe\n");
          return { exitCode: 0, stdout: "ok", stderr: "" };
        }
        if (isCodexInvocation(options.command, options.args)) {
          options.onStdoutChunk?.("Tool: edit_file src/main.ts\n");
          return { exitCode: 0, stdout: "ok", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runPipeline("Implementiere Feature", cwd, DEFAULTS, (msg) => {
        messages.push(msg);
      });

      expect(result.success).toBe(true);
      expect(messages.some((msg) => msg.includes("[codex stdout] Tool: edit_file src/main.ts"))).toBe(false);
      expect(messages.some((msg) => msg.includes("Datei geaendert: src/main.ts"))).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runParallelImplementPhase fuehrt unabhaengige tasks aus und speichert waves", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-parallel-"));
    const runId = "2026-03-11_10-00-00";
    const runDir = resolveRunDir(cwd, runId);
    mkdirSync(join(cwd, ".git"), { recursive: true });
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");
    writeFileSync(runDir.refinementPath, JSON.stringify({
      goal: "Parallel",
      vision_alignment: "Passt.",
      architecture_impact: { new_files: [], modified_files: ["src/a.ts", "src/b.ts"], summary: "Im Budget." },
      current_state: "Alt",
      target_state: "Neu",
      resolved_questions: [],
      risks: [],
      acceptance: [],
      tasks: [
        { id: "task-1", file: "src/a.ts", action: "modify", description: "A", depends_on: [] },
        { id: "task-2", file: "src/b.ts", action: "modify", description: "B", depends_on: [] }
      ],
      follow_up: [],
      open_questions: []
    }), "utf8");

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) return { exitCode: 0, stdout: cwd, stderr: "" };
        if (options.command === "git" && options.args[0] === "worktree" && options.args[1] === "add") return { exitCode: 0, stdout: "", stderr: "" };
        if (isCodexInvocation(options.command, options.args)) return { exitCode: 0, stdout: "Tool: edit_file src/file.ts", stderr: "" };
        if (options.command === "git" && options.args[0] === "status" && options.cwd.includes("task-1")) return { exitCode: 0, stdout: " M src/a.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "status" && options.cwd.includes("task-2")) return { exitCode: 0, stdout: " M src/b.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "diff" && options.cwd.includes("task-1")) return { exitCode: 0, stdout: "diff --git a/src/a.ts b/src/a.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "diff" && options.cwd.includes("task-2")) return { exitCode: 0, stdout: "diff --git a/src/b.ts b/src/b.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "worktree" && options.args[1] === "remove") return { exitCode: 0, stdout: "", stderr: "" };
        if (options.command === "git" && options.args[0] === "apply" && options.args.includes("--reverse")) return { exitCode: 1, stdout: "", stderr: "not applied" };
        if (options.command === "git" && options.args[0] === "apply") return { exitCode: 0, stdout: "", stderr: "" };
        if (options.command === "npx") return { exitCode: 0, stdout: "", stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runParallelImplementPhase({ runId, cwd, config: DEFAULTS, concurrency: 2 });

      expect(result.success).toBe(true);
      expect(readFileSync(runDir.wavesPath, "utf8")).toContain('"concurrency": 2');
      expect(readFileSync(runDir.wavesPath, "utf8")).toContain('"status": "success"');
      expect(readFileSync(runDir.mergeLogPath, "utf8")).toContain("[wave 1] task-1 gemerged");
      expect(readFileSync(join(runDir.tasksPath, "task-1", "patch.diff"), "utf8")).toContain("diff --git a/src/a.ts");
      expect(readFileSync(join(runDir.tasksPath, "task-2", "patch.diff"), "utf8")).toContain("diff --git a/src/b.ts");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runParallelImplementPhase markiert abhaengige tasks als skipped", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-parallel-"));
    const runId = "2026-03-11_10-00-01";
    const runDir = resolveRunDir(cwd, runId);
    mkdirSync(join(cwd, ".git"), { recursive: true });
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");
    writeFileSync(runDir.refinementPath, JSON.stringify({
      goal: "Parallel",
      vision_alignment: "Passt.",
      architecture_impact: { new_files: [], modified_files: ["src/a.ts", "src/c.ts"], summary: "Im Budget." },
      current_state: "Alt",
      target_state: "Neu",
      resolved_questions: [],
      risks: [],
      acceptance: [],
      tasks: [
        { id: "task-1", file: "src/a.ts", action: "modify", description: "A", depends_on: [] },
        { id: "task-3", file: "src/c.ts", action: "modify", description: "C", depends_on: [] },
        { id: "task-2", file: "src/b.ts", action: "modify", description: "B", depends_on: ["task-1"] }
      ],
      follow_up: [],
      open_questions: []
    }), "utf8");

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) return { exitCode: 0, stdout: cwd, stderr: "" };
        if (options.command === "git" && options.args[0] === "worktree" && options.args[1] === "add") return { exitCode: 0, stdout: "", stderr: "" };
        if (isCodexInvocation(options.command, options.args) && options.cwd.includes("task-1")) return { exitCode: 1, stdout: "", stderr: "boom" };
        if (isCodexInvocation(options.command, options.args) && options.cwd.includes("task-3")) return { exitCode: 0, stdout: "Tool: edit_file src/c.ts", stderr: "" };
        if (options.command === "git" && options.args[0] === "status" && options.cwd.includes("task-3")) return { exitCode: 0, stdout: " M src/c.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "diff" && options.cwd.includes("task-3")) return { exitCode: 0, stdout: "diff --git a/src/c.ts b/src/c.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "worktree" && options.args[1] === "remove") return { exitCode: 0, stdout: "", stderr: "" };
        if (options.command === "git" && options.args[0] === "apply") return { exitCode: 0, stdout: "", stderr: "" };
        if (options.command === "npx") return { exitCode: 0, stdout: "", stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runParallelImplementPhase({ runId, cwd, config: DEFAULTS, concurrency: 2 });
      const waves = JSON.parse(readFileSync(runDir.wavesPath, "utf8")) as { status: string; tasks: Array<{ id: string; status: string; error?: string }> };

      expect(result.success).toBe(false);
      expect(result.status).toBe("partial");
      expect(waves.status).toBe("partial");
      expect(waves.tasks.find((task) => task.id === "task-1")?.status).toBe("error");
      expect(waves.tasks.find((task) => task.id === "task-2")?.status).toBe("skipped");
      expect(waves.tasks.find((task) => task.id === "task-3")?.status).toBe("success");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runParallelImplementPhase kann den Typecheck ueberspringen", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-parallel-"));
    const runId = "2026-03-11_10-00-02";
    const runDir = resolveRunDir(cwd, runId);
    mkdirSync(join(cwd, ".git"), { recursive: true });
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");
    writeFileSync(runDir.refinementPath, JSON.stringify({
      goal: "Parallel",
      vision_alignment: "Passt.",
      architecture_impact: { new_files: [], modified_files: ["src/a.ts"], summary: "Im Budget." },
      current_state: "Alt",
      target_state: "Neu",
      resolved_questions: [],
      risks: [],
      acceptance: [],
      tasks: [{ id: "task-1", file: "src/a.ts", action: "modify", description: "A", depends_on: [] }],
      follow_up: [],
      open_questions: []
    }), "utf8");

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) return { exitCode: 0, stdout: cwd, stderr: "" };
        if (options.command === "git" && options.args[0] === "worktree" && options.args[1] === "add") return { exitCode: 0, stdout: "", stderr: "" };
        if (isCodexInvocation(options.command, options.args)) return { exitCode: 0, stdout: "Tool: edit_file src/a.ts", stderr: "" };
        if (options.command === "git" && options.args[0] === "status") return { exitCode: 0, stdout: " M src/a.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "diff") return { exitCode: 0, stdout: "diff --git a/src/a.ts b/src/a.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "worktree" && options.args[1] === "remove") return { exitCode: 0, stdout: "", stderr: "" };
        if (options.command === "git" && options.args[0] === "apply") return { exitCode: 0, stdout: "", stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runParallelImplementPhase({ runId, cwd, config: DEFAULTS, skipTypecheck: true });

      expect(result.success).toBe(true);
      expect(readFileSync(runDir.mergeLogPath, "utf8")).toContain("typecheck uebersprungen");
      expect(runSubprocessMock.mock.calls.some(([call]) => call.command === "npx")).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runResumePhase fuehrt nur fehlgeschlagene und geskippte tasks erneut aus", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-parallel-"));
    const runId = "2026-03-11_10-00-03";
    const runDir = resolveRunDir(cwd, runId);
    mkdirSync(join(cwd, ".git"), { recursive: true });
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");
    writeFileSync(runDir.refinementPath, JSON.stringify({
      goal: "Parallel Resume",
      vision_alignment: "Passt.",
      architecture_impact: { new_files: [], modified_files: ["src/a.ts", "src/b.ts", "src/c.ts"], summary: "Im Budget." },
      current_state: "Alt",
      target_state: "Neu",
      resolved_questions: [],
      risks: [],
      acceptance: [],
      tasks: [
        { id: "task-1", file: "src/a.ts", action: "modify", description: "A", depends_on: [] },
        { id: "task-2", file: "src/b.ts", action: "modify", description: "B", depends_on: [] },
        { id: "task-3", file: "src/c.ts", action: "modify", description: "C", depends_on: ["task-2"] }
      ],
      follow_up: [],
      open_questions: []
    }), "utf8");
    writeFileSync(runDir.wavesPath, JSON.stringify({
      concurrency: 2,
      status: "partial",
      waves: [
        { index: 1, taskIds: ["task-1", "task-2"], status: "partial", mergeStatus: "success", typecheckStatus: "error", typecheckError: "spawn npx ENOENT" },
        { index: 2, taskIds: ["task-3"], status: "error", mergeStatus: "pending", typecheckStatus: "pending" }
      ],
      tasks: [
        { id: "task-1", file: "src/a.ts", action: "modify", description: "A", dependsOn: [], wave: 1, status: "success", changedFiles: ["src/a.ts"], durationMs: 4 },
        { id: "task-2", file: "src/b.ts", action: "modify", description: "B", dependsOn: [], wave: 1, status: "error", changedFiles: ["src/b.ts"], durationMs: 5, error: "keine Dateiaenderungen" },
        { id: "task-3", file: "src/c.ts", action: "modify", description: "C", dependsOn: ["task-2"], wave: 2, status: "skipped", changedFiles: [], error: "vorherige Wave 1 fehlgeschlagen" }
      ]
    }), "utf8");
    writeFileSync(join(cwd, ".agent", "manifest.json"), JSON.stringify({ runs: [{ runId, task: "Parallel Resume", status: "partial", startedAt: "2026-03-11T09:00:00.000Z", completedAt: "2026-03-11T09:10:00.000Z", planPath: runDir.planPath, refinementPath: runDir.refinementPath, gitCommitBefore: "", gitCommitAfter: "" }] }), "utf8");

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) return { exitCode: 0, stdout: cwd, stderr: "" };
        if (options.command === "git" && options.args[0] === "worktree" && options.args[1] === "add") return { exitCode: 0, stdout: "", stderr: "" };
        if (isCodexInvocation(options.command, options.args) && options.cwd.includes("task-2")) return { exitCode: 0, stdout: "Tool: edit_file src/b.ts", stderr: "" };
        if (isCodexInvocation(options.command, options.args) && options.cwd.includes("task-3")) return { exitCode: 0, stdout: "Tool: edit_file src/c.ts", stderr: "" };
        if (options.command === "git" && options.args[0] === "status" && options.cwd.includes("task-2")) return { exitCode: 0, stdout: " M src/b.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "status" && options.cwd.includes("task-3")) return { exitCode: 0, stdout: " M src/c.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "diff" && options.cwd.includes("task-2")) return { exitCode: 0, stdout: "diff --git a/src/b.ts b/src/b.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "diff" && options.cwd.includes("task-3")) return { exitCode: 0, stdout: "diff --git a/src/c.ts b/src/c.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "worktree" && options.args[1] === "remove") return { exitCode: 0, stdout: "", stderr: "" };
        if (options.command === "git" && options.args[0] === "apply") return { exitCode: 0, stdout: "", stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runResumePhase({ runId, cwd, config: DEFAULTS, skipTypecheck: true });
      const state = JSON.parse(readFileSync(runDir.wavesPath, "utf8")) as { status: string; tasks: Array<{ id: string; status: string }> };
      const manifest = readFileSync(join(cwd, ".agent", "manifest.json"), "utf8");
      const codexTaskRuns = runSubprocessMock.mock.calls.filter(([call]) => isCodexInvocation(call.command, call.args));

      expect(result.success).toBe(true);
      expect(state.status).toBe("success");
      expect(state.tasks.find((task) => task.id === "task-1")?.status).toBe("success");
      expect(state.tasks.find((task) => task.id === "task-2")?.status).toBe("success");
      expect(state.tasks.find((task) => task.id === "task-3")?.status).toBe("success");
      expect(codexTaskRuns).toHaveLength(2);
      expect(readFileSync(runDir.mergeLogPath, "utf8")).toContain("Resume gestartet");
      expect(manifest).toContain('"status": "success"');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runResumePhase ueberspringt Codex wenn patch bereits angewendet ist", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-parallel-"));
    const runId = "2026-03-11_10-00-04";
    const runDir = resolveRunDir(cwd, runId);
    mkdirSync(join(cwd, ".git"), { recursive: true });
    mkdirSync(join(runDir.tasksPath, "task-1"), { recursive: true });
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");
    writeFileSync(runDir.refinementPath, JSON.stringify({
      goal: "Parallel Resume Applied",
      vision_alignment: "Passt.",
      architecture_impact: { new_files: [], modified_files: ["src/a.ts"], summary: "Im Budget." },
      current_state: "Alt",
      target_state: "Neu",
      resolved_questions: [],
      risks: [],
      acceptance: [],
      tasks: [{ id: "task-1", file: "src/a.ts", action: "modify", description: "A", depends_on: [] }],
      follow_up: [],
      open_questions: []
    }), "utf8");
    writeFileSync(runDir.wavesPath, JSON.stringify({
      concurrency: 1,
      status: "partial",
      waves: [{ index: 1, taskIds: ["task-1"], status: "pending", mergeStatus: "pending", typecheckStatus: "pending" }],
      tasks: [{ id: "task-1", file: "src/a.ts", action: "modify", description: "A", dependsOn: [], wave: 1, status: "pending", changedFiles: ["src/a.ts"] }]
    }), "utf8");
    writeFileSync(join(runDir.tasksPath, "task-1", "patch.diff"), "diff --git a/src/a.ts b/src/a.ts\n", "utf8");
    writeFileSync(join(cwd, ".agent", "manifest.json"), JSON.stringify({ runs: [{ runId, task: "Parallel Resume Applied", status: "partial", startedAt: "2026-03-11T09:00:00.000Z", completedAt: "2026-03-11T09:10:00.000Z", planPath: runDir.planPath, refinementPath: runDir.refinementPath, gitCommitBefore: "", gitCommitAfter: "" }] }), "utf8");

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) return { exitCode: 0, stdout: cwd, stderr: "" };
        if (options.command === "git" && options.args[0] === "apply" && options.args.includes("--reverse")) return { exitCode: 0, stdout: "", stderr: "" };
        if (options.command === "git" && options.args[0] === "apply") return { exitCode: 1, stdout: "", stderr: "should not apply" };
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runResumePhase({ runId, cwd, config: DEFAULTS, skipTypecheck: true });
      const state = JSON.parse(readFileSync(runDir.wavesPath, "utf8")) as { status: string; tasks: Array<{ id: string; status: string }> };
      const codexTaskRuns = runSubprocessMock.mock.calls.filter(([call]) => isCodexInvocation(call.command, call.args));
      const directApplyCalls = runSubprocessMock.mock.calls.filter(([call]) => call.command === "git" && call.args[0] === "apply" && !call.args.includes("--reverse"));

      expect(result.success).toBe(true);
      expect(state.status).toBe("success");
      expect(state.tasks.find((task) => task.id === "task-1")?.status).toBe("success");
      expect(codexTaskRuns).toHaveLength(0);
      expect(directApplyCalls).toHaveLength(0);
      expect(readFileSync(runDir.mergeLogPath, "utf8")).toContain("bereits gemerged");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runResumePhase verwendet vorhandenen patch vor Codex-rerun", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-parallel-"));
    const runId = "2026-03-11_10-00-05";
    const runDir = resolveRunDir(cwd, runId);
    mkdirSync(join(cwd, ".git"), { recursive: true });
    mkdirSync(join(runDir.tasksPath, "task-1"), { recursive: true });
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");
    writeFileSync(runDir.refinementPath, JSON.stringify({
      goal: "Parallel Resume Patch",
      vision_alignment: "Passt.",
      architecture_impact: { new_files: [], modified_files: ["src/a.ts"], summary: "Im Budget." },
      current_state: "Alt",
      target_state: "Neu",
      resolved_questions: [],
      risks: [],
      acceptance: [],
      tasks: [{ id: "task-1", file: "src/a.ts", action: "modify", description: "A", depends_on: [] }],
      follow_up: [],
      open_questions: []
    }), "utf8");
    writeFileSync(runDir.wavesPath, JSON.stringify({
      concurrency: 1,
      status: "partial",
      waves: [{ index: 1, taskIds: ["task-1"], status: "error", mergeStatus: "pending", typecheckStatus: "pending" }],
      tasks: [{ id: "task-1", file: "src/a.ts", action: "modify", description: "A", dependsOn: [], wave: 1, status: "error", changedFiles: ["src/a.ts"], error: "kaputt" }]
    }), "utf8");
    writeFileSync(join(runDir.tasksPath, "task-1", "patch.diff"), "diff --git a/src/a.ts b/src/a.ts\n", "utf8");
    writeFileSync(join(cwd, ".agent", "manifest.json"), JSON.stringify({ runs: [{ runId, task: "Parallel Resume Patch", status: "partial", startedAt: "2026-03-11T09:00:00.000Z", completedAt: "2026-03-11T09:10:00.000Z", planPath: runDir.planPath, refinementPath: runDir.refinementPath, gitCommitBefore: "", gitCommitAfter: "" }] }), "utf8");

    try {
      let reverseChecks = 0;
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) return { exitCode: 0, stdout: cwd, stderr: "" };
        if (options.command === "git" && options.args[0] === "apply" && options.args.includes("--reverse")) {
          reverseChecks += 1;
          return { exitCode: reverseChecks < 3 ? 1 : 0, stdout: "", stderr: reverseChecks < 3 ? "not applied" : "" };
        }
        if (options.command === "git" && options.args[0] === "apply") return { exitCode: 0, stdout: "", stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runResumePhase({ runId, cwd, config: DEFAULTS, skipTypecheck: true });
      const state = JSON.parse(readFileSync(runDir.wavesPath, "utf8")) as { status: string; tasks: Array<{ id: string; status: string }> };
      const codexTaskRuns = runSubprocessMock.mock.calls.filter(([call]) => isCodexInvocation(call.command, call.args));
      const directApplyCalls = runSubprocessMock.mock.calls.filter(([call]) => call.command === "git" && call.args[0] === "apply" && !call.args.includes("--reverse"));

      expect(result.success).toBe(true);
      expect(state.status).toBe("success");
      expect(state.tasks.find((task) => task.id === "task-1")?.status).toBe("success");
      expect(codexTaskRuns).toHaveLength(0);
      expect(directApplyCalls).toHaveLength(1);
      expect(readFileSync(runDir.mergeLogPath, "utf8")).toContain("bereits gemerged");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runResumePhase nutzt direct-write fuer new-file-exists", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-parallel-"));
    const runId = "2026-03-17_10-00-06";
    const runDir = resolveRunDir(cwd, runId);
    mkdirSync(join(cwd, ".git"), { recursive: true });
    mkdirSync(join(cwd, "src"), { recursive: true });
    mkdirSync(join(runDir.tasksPath, "task-1"), { recursive: true });
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(join(cwd, "src", "new-file.ts"), "export const stale = false;\n", "utf8");
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");
    writeFileSync(runDir.refinementPath, JSON.stringify({
      goal: "Parallel Resume Direct Write",
      vision_alignment: "Passt.",
      architecture_impact: { new_files: ["src/new-file.ts"], modified_files: [], summary: "Im Budget." },
      current_state: "Alt",
      target_state: "Neu",
      resolved_questions: [],
      risks: [],
      acceptance: [],
      tasks: [{ id: "task-1", file: "src/new-file.ts", action: "create", description: "Datei anlegen", depends_on: [] }],
      follow_up: [],
      open_questions: []
    }), "utf8");
    writeFileSync(runDir.wavesPath, JSON.stringify({
      concurrency: 1,
      status: "partial",
      waves: [{ index: 1, taskIds: ["task-1"], status: "error", mergeStatus: "error", typecheckStatus: "pending" }],
      tasks: [{ id: "task-1", file: "src/new-file.ts", action: "create", description: "Datei anlegen", dependsOn: [], wave: 1, status: "error", changedFiles: ["src/new-file.ts"], error: "already exists in working directory" }]
    }), "utf8");
    writeFileSync(join(runDir.tasksPath, "task-1", "patch.diff"), [
      "diff --git a/src/new-file.ts b/src/new-file.ts",
      "new file mode 100644",
      "index 0000000..1111111",
      "--- /dev/null",
      "+++ b/src/new-file.ts",
      "@@ -0,0 +1,2 @@",
      "+export const created = true;",
      "+console.log(created);",
      ""
    ].join("\n"), "utf8");
    writeFileSync(join(cwd, ".agent", "manifest.json"), JSON.stringify({ runs: [{ runId, task: "Parallel Resume Direct Write", status: "partial", startedAt: "2026-03-11T09:00:00.000Z", completedAt: "2026-03-11T09:10:00.000Z", planPath: runDir.planPath, refinementPath: runDir.refinementPath, gitCommitBefore: "", gitCommitAfter: "" }] }), "utf8");

    try {
      let reverseChecks = 0;
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) return { exitCode: 0, stdout: cwd, stderr: "" };
        if (options.command === "git" && options.args[0] === "apply" && options.args.includes("--reverse")) {
          reverseChecks += 1;
          return { exitCode: reverseChecks === 1 ? 1 : 0, stdout: "", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runResumePhase({ runId, cwd, config: DEFAULTS, skipTypecheck: true });
      const codexTaskRuns = runSubprocessMock.mock.calls.filter(([call]) => isCodexInvocation(call.command, call.args));
      const directApplyCalls = runSubprocessMock.mock.calls.filter(([call]) => call.command === "git" && call.args[0] === "apply" && !call.args.includes("--reverse"));

      expect(result.success).toBe(true);
      expect(codexTaskRuns).toHaveLength(0);
      expect(directApplyCalls).toHaveLength(0);
      expect(readFileSync(join(cwd, "src", "new-file.ts"), "utf8")).toBe("export const created = true;\nconsole.log(created);\n");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runResumePhase gibt bei merge-conflict den aktuellen Datei-Kontext weiter", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-parallel-"));
    const runId = "2026-03-17_10-00-07";
    const runDir = resolveRunDir(cwd, runId);
    mkdirSync(join(cwd, ".git"), { recursive: true });
    mkdirSync(join(cwd, "src"), { recursive: true });
    mkdirSync(join(runDir.tasksPath, "task-1"), { recursive: true });
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(join(cwd, "src", "conflict.ts"), "export const current = 1;\n", "utf8");
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");
    writeFileSync(runDir.refinementPath, JSON.stringify({
      goal: "Parallel Resume Context",
      vision_alignment: "Passt.",
      architecture_impact: { new_files: [], modified_files: ["src/conflict.ts"], summary: "Im Budget." },
      current_state: "Alt",
      target_state: "Neu",
      resolved_questions: [],
      risks: [],
      acceptance: [],
      tasks: [{ id: "task-1", file: "src/conflict.ts", action: "modify", description: "Datei reparieren", depends_on: [] }],
      follow_up: [],
      open_questions: []
    }), "utf8");
    writeFileSync(runDir.wavesPath, JSON.stringify({
      concurrency: 1,
      status: "partial",
      waves: [{ index: 1, taskIds: ["task-1"], status: "error", mergeStatus: "error", typecheckStatus: "pending" }],
      tasks: [{ id: "task-1", file: "src/conflict.ts", action: "modify", description: "Datei reparieren", dependsOn: [], wave: 1, status: "error", changedFiles: ["src/conflict.ts"], error: "patch does not apply" }]
    }), "utf8");
    writeFileSync(join(runDir.tasksPath, "task-1", "patch.diff"), "diff --git a/src/conflict.ts b/src/conflict.ts\n", "utf8");
    writeFileSync(join(runDir.tasksPath, "task-1", "stderr.txt"), "patch does not apply\n", "utf8");
    writeFileSync(join(cwd, ".agent", "manifest.json"), JSON.stringify({ runs: [{ runId, task: "Parallel Resume Context", status: "partial", startedAt: "2026-03-11T09:00:00.000Z", completedAt: "2026-03-11T09:10:00.000Z", planPath: runDir.planPath, refinementPath: runDir.refinementPath, gitCommitBefore: "", gitCommitAfter: "" }] }), "utf8");

    try {
      let codexPrompt = "";
      runSubprocessMock.mockImplementation(async (options) => {
        if (isGitMetaCall(options.command, options.args)) return { exitCode: 0, stdout: cwd, stderr: "" };
        if (options.command === "git" && options.args[0] === "apply" && options.args.includes("--reverse")) return { exitCode: 1, stdout: "", stderr: "not applied" };
        if (options.command === "git" && options.args[0] === "worktree" && options.args[1] === "add") return { exitCode: 0, stdout: "", stderr: "" };
        if (isCodexInvocation(options.command, options.args)) {
          codexPrompt = options.stdin ?? options.args[1] ?? "";
          return { exitCode: 0, stdout: "Tool: edit_file src/conflict.ts", stderr: "" };
        }
        if (options.command === "git" && options.args[0] === "status") return { exitCode: 0, stdout: " M src/conflict.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "diff") return { exitCode: 0, stdout: "diff --git a/src/conflict.ts b/src/conflict.ts\n", stderr: "" };
        if (options.command === "git" && options.args[0] === "worktree" && options.args[1] === "remove") return { exitCode: 0, stdout: "", stderr: "" };
        if (options.command === "git" && options.args[0] === "apply") return { exitCode: 0, stdout: "", stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const result = await runResumePhase({ runId, cwd, config: DEFAULTS, skipTypecheck: true });

      expect(result.success).toBe(true);
      expect(codexPrompt).toContain("aktuellen Datei-Stand");
      expect(codexPrompt).toContain("export const current = 1;");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("runParallelImplementPhase verweist bei bestehendem state auf resume", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-parallel-"));
    const runId = "2026-03-11_10-00-08";
    const runDir = resolveRunDir(cwd, runId);
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");
    writeFileSync(runDir.refinementPath, JSON.stringify({
      goal: "Parallel Existing",
      vision_alignment: "Passt.",
      architecture_impact: { new_files: [], modified_files: ["src/a.ts"], summary: "Im Budget." },
      current_state: "Alt",
      target_state: "Neu",
      resolved_questions: [],
      risks: [],
      acceptance: [],
      tasks: [{ id: "task-1", file: "src/a.ts", action: "modify", description: "A", depends_on: [] }],
      follow_up: [],
      open_questions: []
    }), "utf8");
    writeFileSync(runDir.wavesPath, JSON.stringify({ concurrency: 1, status: "partial", waves: [], tasks: [] }), "utf8");

    try {
      const result = await runParallelImplementPhase({ runId, cwd, config: DEFAULTS });
      expect(result.success).toBe(false);
      expect(result.error).toContain("devkit resume");
      expect(runSubprocessMock).not.toHaveBeenCalled();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
