/**
 * @fileoverview Unit tests for run directory helpers.
 *
 * Tests cover:
 * - Run directory creation and absolute paths
 * - Timestamp formatting and file name conventions
 * - Unique run IDs over time
 *
 * @see {@link ../src/runDir.js} for implementation
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { createRunDir, formatTimestampId, getBlockedDependency, getResumableTasks, isResumableRun, loadManifest, readParallelState, resetTaskStatus, resetWaveStatus, resolveRunDir, type ParallelRunState } from "../src/runDir.js";
import type { StructuredTask } from "../src/scheduler.js";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe("runDir", () => {
  test("createRunDir erstellt .agent/run/<id>/ Verzeichnis", () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-rundir-"));

    try {
      const runDir = createRunDir(cwd);
      expect(existsSync(runDir.basePath)).toBe(true);
      expect(existsSync(join(cwd, ".agent", "run", runDir.id))).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("createRunDir gibt korrekte, absolute Pfade zurueck", () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-rundir-"));

    try {
      const runDir = createRunDir(cwd);
      expect(isAbsolute(runDir.basePath)).toBe(true);
      expect(isAbsolute(runDir.planPath)).toBe(true);
      expect(isAbsolute(runDir.refinementPath)).toBe(true);
      expect(isAbsolute(runDir.configPath)).toBe(true);
      expect(isAbsolute(runDir.plannerStdoutPath)).toBe(true);
      expect(isAbsolute(runDir.plannerStderrPath)).toBe(true);
      expect(isAbsolute(runDir.implementerStdoutPath)).toBe(true);
      expect(isAbsolute(runDir.implementerStderrPath)).toBe(true);
      expect(runDir.planPath).toBe(join(runDir.basePath, "plan.md"));
      expect(runDir.refinementPath).toBe(join(runDir.basePath, "refinement.json"));
      expect(runDir.configPath).toBe(join(runDir.basePath, "config.json"));
      expect(runDir.plannerStdoutPath).toBe(join(runDir.basePath, "planner.stdout"));
      expect(runDir.plannerStderrPath).toBe(join(runDir.basePath, "planner.stderr"));
      expect(runDir.implementerStdoutPath).toBe(
        join(runDir.basePath, "implementer.stdout")
      );
      expect(runDir.implementerStderrPath).toBe(
        join(runDir.basePath, "implementer.stderr")
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("formatTimestampId hat korrektes Format YYYY-MM-DD_HH-mm-ss", () => {
    const id = formatTimestampId(new Date("2026-02-27T14:30:05"));
    expect(id).toBe("2026-02-27_14-30-05");
    expect(id).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
  });

  test("planPath endet auf plan.md", () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-rundir-"));

    try {
      const runDir = createRunDir(cwd);
      expect(runDir.planPath.endsWith("plan.md")).toBe(true);
      expect(runDir.refinementPath.endsWith("refinement.json")).toBe(true);
      expect(runDir.configPath.endsWith("config.json")).toBe(true);
      expect(runDir.plannerStdoutPath.endsWith("planner.stdout")).toBe(true);
      expect(runDir.plannerStderrPath.endsWith("planner.stderr")).toBe(true);
      expect(runDir.implementerStdoutPath.endsWith("implementer.stdout")).toBe(true);
      expect(runDir.implementerStderrPath.endsWith("implementer.stderr")).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("mehrere Aufrufe erzeugen unterschiedliche IDs (zeitversetzt)", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-rundir-"));

    try {
      const first = createRunDir(cwd);
      await wait(1_100);
      const second = createRunDir(cwd);

      expect(first.id).not.toBe(second.id);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("loadManifest faellt bei korruptem manifest auf leere runs zurueck", () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-rundir-"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      mkdirSync(join(cwd, ".agent"), { recursive: true });
      writeFileSync(join(cwd, ".agent", "manifest.json"), "{kaputt", "utf8");
      expect(loadManifest(cwd)).toEqual({ runs: [] });
    } finally {
      errorSpy.mockRestore();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("readParallelState gibt null bei korruptem state zurueck", () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-rundir-"));
    const runDir = resolveRunDir(cwd, "2026-03-24_10-00-00");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      mkdirSync(runDir.basePath, { recursive: true });
      writeFileSync(runDir.wavesPath, "{kaputt", "utf8");
      expect(readParallelState(runDir)).toBeNull();
    } finally {
      errorSpy.mockRestore();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("resume-helfer erkennen und resetten resumable tasks", () => {
    const wave: StructuredTask[] = [
      { id: "task-1", file: "src/a.ts", action: "modify", description: "A", depends_on: [] },
      { id: "task-2", file: "src/b.ts", action: "modify", description: "B", depends_on: ["task-1"] }
    ];
    const state: ParallelRunState = {
      concurrency: 2,
      status: "partial",
      waves: [{ index: 1, taskIds: ["task-1", "task-2"], status: "error", mergeStatus: "pending", typecheckStatus: "error", typecheckError: "boom" }],
      tasks: [
        { id: "task-1", file: "src/a.ts", action: "modify", description: "A", dependsOn: [], wave: 1, status: "success", changedFiles: ["src/a.ts"], durationMs: 5 },
        { id: "task-2", file: "src/b.ts", action: "modify", description: "B", dependsOn: ["task-1"], wave: 1, status: "error", changedFiles: ["src/b.ts"], durationMs: 6, error: "kaputt" }
      ]
    };

    expect(getResumableTasks(state, wave).map((task) => task.id)).toEqual(["task-2"]);
    resetTaskStatus(state, ["task-2"]);
    resetWaveStatus(state, 1);
    expect(state.tasks[1]).toMatchObject({ status: "pending", changedFiles: [] });
    expect(state.tasks[1]?.error).toBeUndefined();
    expect(state.waves[0]).toMatchObject({ status: "pending", mergeStatus: "pending", typecheckStatus: "pending" });
  });

  test("getResumableTasks blockiert pending tasks mit pending dependencies", () => {
    const wave: StructuredTask[] = [
      { id: "task-1", file: "src/a.ts", action: "modify", description: "A", depends_on: [] },
      { id: "task-2", file: "src/b.ts", action: "modify", description: "B", depends_on: ["task-1"] }
    ];
    const state: ParallelRunState = {
      concurrency: 2,
      status: "partial",
      waves: [{ index: 1, taskIds: ["task-1", "task-2"], status: "pending", mergeStatus: "pending", typecheckStatus: "pending" }],
      tasks: [
        { id: "task-1", file: "src/a.ts", action: "modify", description: "A", dependsOn: [], wave: 1, status: "pending", changedFiles: [] },
        { id: "task-2", file: "src/b.ts", action: "modify", description: "B", dependsOn: ["task-1"], wave: 1, status: "pending", changedFiles: [] }
      ]
    };

    expect(getBlockedDependency(wave[1] as StructuredTask, state)).toBe("abhaengig von task-1");
    expect(getResumableTasks(state, wave).map((task) => task.id)).toEqual(["task-1"]);
    state.tasks[0]!.status = "success";
    expect(getBlockedDependency(wave[1] as StructuredTask, state)).toBe("");
    expect(getResumableTasks(state, wave).map((task) => task.id)).toEqual(["task-2"]);
  });

  test("isResumableRun prueft waves.json und fehlgeschlagene tasks", () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-rundir-"));
    const runDir = resolveRunDir(cwd, "2026-03-12_21-17-52");

    try {
      mkdirSync(runDir.basePath, { recursive: true });
      expect(isResumableRun(runDir)).toEqual({ resumable: false, reason: "Resume ist nur fuer Parallel-Runs mit waves.json moeglich." });
      writeFileSync(runDir.refinementPath, "{}", "utf8");
      writeFileSync(runDir.wavesPath, JSON.stringify({ concurrency: 1, status: "success", waves: [], tasks: [{ id: "task-1", status: "success" }] }), "utf8");
      expect(isResumableRun(runDir)).toEqual({ resumable: false, reason: "Keine fehlgeschlagenen oder uebersprungenen Tasks zum Fortsetzen." });
      writeFileSync(runDir.wavesPath, JSON.stringify({ concurrency: 1, status: "partial", waves: [], tasks: [{ id: "task-1", status: "pending" }] }), "utf8");
      expect(isResumableRun(runDir)).toEqual({ resumable: true });
      writeFileSync(runDir.wavesPath, JSON.stringify({ concurrency: 1, status: "partial", waves: [], tasks: [{ id: "task-1", status: "error" }] }), "utf8");
      expect(isResumableRun(runDir)).toEqual({ resumable: true });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
