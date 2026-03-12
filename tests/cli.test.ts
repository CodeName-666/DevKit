/**
 * @fileoverview Unit tests for CLI argument handling.
 *
 * Tests cover:
 * - Help and version output
 * - Run command wiring to the pipeline
 * - Error handling for invalid commands and options
 *
 * @see {@link ../src/runCli.js} for implementation
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { runParallelImplementPhase, runPipeline, runPlanPhase, runResumePhase } from "../src/pipeline.js";
import { runCli } from "../src/runCli.js";
import { resolveRunDir } from "../src/runDir.js";

vi.mock("../src/pipeline.js", () => ({
  runBatch: vi.fn(),
  runImplementPhase: vi.fn(),
  runPipeline: vi.fn(),
  runPlanPhase: vi.fn(),
  runParallelImplementPhase: vi.fn(),
  runReplanPhase: vi.fn(),
  runResumePhase: vi.fn()
}));

const runPipelineMock = vi.mocked(runPipeline);
const runPlanPhaseMock = vi.mocked(runPlanPhase);
const runParallelImplementPhaseMock = vi.mocked(runParallelImplementPhase);
const runResumePhaseMock = vi.mocked(runResumePhase);
const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };

describe("runCli", () => {
  beforeEach(() => {
    runPipelineMock.mockReset();
    runPlanPhaseMock.mockReset();
    runParallelImplementPhaseMock.mockReset();
    runResumePhaseMock.mockReset();
  });

  test("shows help when no command is provided", async () => {
    const result = await runCli([]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: devkit");
    expect(result.stdout).toContain("run <aufgabe>");
    expect(result.stdout).toContain("resume <run-id>");
    expect(result.stdout).toContain("--verbose");
    expect(result.stderr).toBe("");
  });

  test("prints version", async () => {
    const result = await runCli(["version"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${version}\n`);
  });

  test("run ohne Aufgabe gibt Fehler", async () => {
    const result = await runCli(["run"]);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Aufgabe fehlt");
    expect(runPipelineMock).not.toHaveBeenCalled();
  });

  test("run mit Aufgabe ruft runPipeline auf", async () => {
    runPipelineMock.mockResolvedValue({
      success: true,
      runId: "2026-02-27_14-30-05",
      planPath: "/tmp/plan.md"
    });

    await runCli(["run", "Implementiere", "Feature", "X"]);

    expect(runPipelineMock).toHaveBeenCalledWith(
      "Implementiere Feature X",
      process.cwd(),
      expect.objectContaining({
        roles: expect.objectContaining({
          planner: expect.objectContaining({
            type: "claude",
            allowedTools: "Write,Read,Edit,Bash,mcp__*"
          }),
          implementer: expect.objectContaining({
            type: "codex",
            model: "gpt-5.2-codex"
          })
        })
      }),
      expect.any(Function),
      expect.objectContaining({ verbose: false })
    );
  });

  test("run mit Optionen ueberschreibt Config-Werte", async () => {
    runPipelineMock.mockResolvedValue({
      success: true,
      runId: "2026-02-27_14-30-05",
      planPath: "/tmp/plan.md"
    });

    await runCli([
      "run",
      "Implementiere",
      "Feature",
      "--tools",
      "Read,Write"
    ]);

    expect(runPipelineMock).toHaveBeenCalledWith(
      "Implementiere Feature",
      process.cwd(),
      expect.objectContaining({
        roles: expect.objectContaining({
          planner: expect.objectContaining({
            type: "claude",
            allowedTools: "Read,Write"
          }),
          implementer: expect.objectContaining({
            type: "codex",
            model: "gpt-5.2-codex"
          })
        })
      }),
      expect.any(Function),
      expect.objectContaining({ verbose: false })
    );
  });

  test("run mit --planner-model setzt Modell", async () => {
    runPipelineMock.mockResolvedValue({
      success: true,
      runId: "test-run",
      planPath: "/tmp/plan.md"
    });

    await runCli(["run", "Task", "--planner-model", "claude-opus-4-6"]);

    expect(runPipelineMock).toHaveBeenCalledWith(
      "Task",
      process.cwd(),
      expect.objectContaining({
        roles: expect.objectContaining({
          planner: expect.objectContaining({
            model: "claude-opus-4-6"
          })
        })
      }),
      expect.any(Function),
      expect.objectContaining({ verbose: false })
    );
  });

  test("run mit --implementer-model setzt Modell", async () => {
    runPipelineMock.mockResolvedValue({
      success: true,
      runId: "test-run",
      planPath: "/tmp/plan.md"
    });

    await runCli(["run", "Task", "--implementer-model", "o4-mini"]);

    expect(runPipelineMock).toHaveBeenCalledWith(
      "Task",
      process.cwd(),
      expect.objectContaining({
        roles: expect.objectContaining({
          implementer: expect.objectContaining({
            model: "o4-mini"
          })
        })
      }),
      expect.any(Function),
      expect.objectContaining({ verbose: false })
    );
  });

  test("run mit --verbose setzt verbose option", async () => {
    runPipelineMock.mockResolvedValue({
      success: true,
      runId: "test-run",
      planPath: "/tmp/plan.md"
    });

    await runCli(["run", "Task", "--verbose"]);
    expect(runPipelineMock).toHaveBeenCalledWith(
      "Task",
      process.cwd(),
      expect.any(Object),
      expect.any(Function),
      expect.objectContaining({ verbose: true })
    );
  });

  test("run mit --structured setzt structured option", async () => {
    runPipelineMock.mockResolvedValue({
      success: true,
      runId: "test-run",
      planPath: "/tmp/plan.md"
    });

    await runCli(["run", "Task", "--structured"]);
    expect(runPipelineMock).toHaveBeenCalledWith(
      "Task",
      process.cwd(),
      expect.any(Object),
      expect.any(Function),
      expect.objectContaining({ structured: true })
    );
  });

  test("run mit --parallel ohne --structured gibt fehler", async () => {
    const result = await runCli(["run", "Task", "--parallel"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--parallel erfordert --structured");
    expect(runPipelineMock).not.toHaveBeenCalled();
  });

  test("run mit --structured --parallel --concurrency uebergibt optionen", async () => {
    runPipelineMock.mockResolvedValue({
      success: true,
      runId: "test-run",
      planPath: "/tmp/plan.md"
    });

    await runCli(["run", "Task", "--structured", "--parallel", "--concurrency", "4"]);

    expect(runPipelineMock).toHaveBeenCalledWith(
      "Task",
      process.cwd(),
      expect.any(Object),
      expect.any(Function),
      expect.objectContaining({ structured: true, parallel: true, concurrency: 4 })
    );
  });

  test("run mit ungueltigem concurrency-wert gibt fehler", async () => {
    const result = await runCli(["run", "Task", "--structured", "--parallel", "--concurrency", "0"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Ungueltiger Wert fuer --concurrency");
  });

  test("plan mit --structured ruft runPlanPhase mit structured flag auf", async () => {
    runPlanPhaseMock.mockResolvedValue({
      success: true,
      runId: "test-run",
      planPath: "/tmp/plan.md"
    });

    const result = await runCli(["plan", "Task", "--structured"]);

    expect(result.code).toBe(0);
    expect(runPlanPhaseMock).toHaveBeenCalledWith(expect.objectContaining({
      task: "Task",
      structured: true
    }));
  });

  test("implement mit --parallel ruft parallelen runner auf", async () => {
    runParallelImplementPhaseMock.mockResolvedValue({
      success: true,
      runId: "test-run",
      planPath: "/tmp/plan.md"
    });

    const cwd = mkdtempSync(join(tmpdir(), "devkit-cli-"));
    const previousCwd = process.cwd();
    const runDir = resolveRunDir(cwd, "test-run");
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");

    try {
      process.chdir(cwd);
      const result = await runCli(["implement", "test-run", "--parallel", "--concurrency", "2"]);

      expect(result.code).toBe(0);
      expect(runParallelImplementPhaseMock).toHaveBeenCalledWith(expect.objectContaining({
        runId: "test-run",
        concurrency: 2
      }));
    } finally {
      process.chdir(previousCwd);
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("resume ruft runResumePhase mit skip-typecheck auf", async () => {
    runResumePhaseMock.mockResolvedValue({
      success: true,
      runId: "test-run",
      planPath: "/tmp/plan.md"
    });

    const cwd = mkdtempSync(join(tmpdir(), "devkit-cli-"));
    const previousCwd = process.cwd();
    const runDir = resolveRunDir(cwd, "test-run");
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.planPath, "# Plan\n", "utf8");
    writeFileSync(runDir.wavesPath, JSON.stringify({ concurrency: 2, status: "partial", waves: [], tasks: [{ id: "task-1", status: "success" }, { id: "task-2", status: "error" }] }), "utf8");

    try {
      process.chdir(cwd);
      const result = await runCli(["resume", "test-run", "--concurrency", "2", "--skip-typecheck"]);

      expect(result.code).toBe(0);
      expect(result.stdout).toContain("Resume abgeschlossen");
      expect(result.stdout).toContain("1/2 Tasks erfolgreich.");
      expect(runResumePhaseMock).toHaveBeenCalledWith(expect.objectContaining({
        runId: "test-run",
        concurrency: 2,
        skipTypecheck: true
      }));
    } finally {
      process.chdir(previousCwd);
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("run ohne --planner-model Wert gibt Fehler", async () => {
    const result = await runCli(["run", "Task", "--planner-model"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Fehlender Wert fuer --planner-model");
  });

  test("run zeigt Erfolg mit Run-ID und Plan-Pfad", async () => {
    runPipelineMock.mockResolvedValue({
      success: true,
      runId: "2026-02-27_14-30-05",
      planPath: "/tmp/plan.md"
    });

    const result = await runCli(["run", "Implementiere", "Feature", "X"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Run erfolgreich.");
    expect(result.stdout).toContain("2026-02-27_14-30-05");
    expect(result.stdout).toContain("/tmp/plan.md");
    expect(result.stderr).toBe("");
  });

  test("run zeigt Fehlermeldung bei Pipeline-Fehler", async () => {
    runPipelineMock.mockResolvedValue({
      success: false,
      runId: "2026-02-27_14-30-05",
      planPath: "/tmp/plan.md",
      error: "Claude Code fehlgeschlagen"
    });

    const result = await runCli(["run", "Implementiere", "Feature", "X"]);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Claude Code fehlgeschlagen");
  });

  test("hello-kommando existiert nicht mehr", async () => {
    const result = await runCli(["hello"]);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unknown command");
  });

  test("returns an error for unknown commands", async () => {
    const result = await runCli(["nope"]);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unknown command");
  });

  test("run mit ungueltiger option gibt Fehler", async () => {
    const result = await runCli(["run", "Task", "--unknown"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Unbekannte Option");
    expect(runPipelineMock).not.toHaveBeenCalled();
  });

  test("run mit ungueltigem planner-agent gibt Fehler", async () => {
    const result = await runCli(["run", "Task", "--planner", "gemini"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Unbekannte Option");
    expect(runPipelineMock).not.toHaveBeenCalled();
  });
});
