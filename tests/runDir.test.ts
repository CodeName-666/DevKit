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
      expect(isAbsolute(runDir.configPath)).toBe(true);
      expect(isAbsolute(runDir.claudeStdoutPath)).toBe(true);
      expect(isAbsolute(runDir.claudeStderrPath)).toBe(true);
      expect(isAbsolute(runDir.codexStdoutPath)).toBe(true);
      expect(isAbsolute(runDir.codexStderrPath)).toBe(true);
      expect(runDir.planPath).toBe(join(runDir.basePath, "plan.md"));
      expect(runDir.configPath).toBe(join(runDir.basePath, "config.json"));
      expect(runDir.claudeStdoutPath).toBe(join(runDir.basePath, "claude.stdout"));
      expect(runDir.claudeStderrPath).toBe(join(runDir.basePath, "claude.stderr"));
      expect(runDir.codexStdoutPath).toBe(join(runDir.basePath, "codex.stdout"));
      expect(runDir.codexStderrPath).toBe(join(runDir.basePath, "codex.stderr"));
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
      expect(runDir.configPath.endsWith("config.json")).toBe(true);
      expect(runDir.claudeStdoutPath.endsWith("claude.stdout")).toBe(true);
      expect(runDir.claudeStderrPath.endsWith("claude.stderr")).toBe(true);
      expect(runDir.codexStdoutPath.endsWith("codex.stdout")).toBe(true);
      expect(runDir.codexStderrPath.endsWith("codex.stderr")).toBe(true);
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
