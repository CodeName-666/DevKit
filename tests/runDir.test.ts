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
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { describe, expect, test } from "vitest";
import { createRunDir, formatTimestampId } from "../src/runDir.js";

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
});
