import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { applyPatch, buildDag, checkPatchApplyState, cleanupTrackedWorktrees, computeWaves, createTaskWorktree, isPatchApplied, parseStructuredRefinement, runTypecheck } from "../src/scheduler.js";
import { runSubprocess } from "../src/subprocess.js";

vi.mock("node:child_process", () => ({
  spawnSync: vi.fn()
}));

vi.mock("../src/subprocess.js", () => ({
  runSubprocess: vi.fn()
}));

const runSubprocessMock = vi.mocked(runSubprocess);
const spawnSyncMock = vi.mocked(spawnSync);

function refinementJson(tasks: unknown[]): string {
  return JSON.stringify({
    goal: "Parallel",
    vision_alignment: "Passt.",
    architecture_impact: {
      new_files: [],
      modified_files: ["src/pipeline.ts"],
      summary: "Im Budget."
    },
    current_state: "Alt",
    target_state: "Neu",
    resolved_questions: [],
    risks: [],
    acceptance: [],
    tasks,
    follow_up: [],
    open_questions: []
  });
}

describe("scheduler", () => {
  beforeEach(() => {
    runSubprocessMock.mockReset();
    spawnSyncMock.mockReset();
  });

  test("parseStructuredRefinement vergibt fallback-ids", () => {
    const parsed = parseStructuredRefinement(refinementJson([
      { file: "src/a.ts", action: "create", description: "A" },
      { file: "src/b.ts", action: "modify", description: "B" }
    ]));

    expect(parsed.tasks.map((task) => task.id)).toEqual(["task-1", "task-2"]);
    expect(parsed.tasks.map((task) => task.depends_on)).toEqual([[], []]);
  });

  test("parseStructuredRefinement erkennt doppelte ids", () => {
    expect(() => parseStructuredRefinement(refinementJson([
      { id: "task-1", file: "src/a.ts", action: "create", description: "A", depends_on: [] },
      { id: "task-1", file: "src/b.ts", action: "modify", description: "B", depends_on: [] }
    ]))).toThrow("doppelte Task-ID");
  });

  test("parseStructuredRefinement erkennt unbekannte depends_on ids", () => {
    expect(() => parseStructuredRefinement(refinementJson([
      { id: "task-1", file: "src/a.ts", action: "create", description: "A", depends_on: ["task-9"] }
    ]))).toThrow("unbekannte depends_on-Referenz");
  });

  test("parseStructuredRefinement erkennt zyklen", () => {
    expect(() => parseStructuredRefinement(refinementJson([
      { id: "task-1", file: "src/a.ts", action: "create", description: "A", depends_on: ["task-2"] },
      { id: "task-2", file: "src/b.ts", action: "modify", description: "B", depends_on: ["task-1"] }
    ]))).toThrow("zyklische Abhaengigkeit");
  });

  test("computeWaves bildet diamant-graphen korrekt ab", () => {
    const tasks = parseStructuredRefinement(refinementJson([
      { id: "task-1", file: "src/types.ts", action: "create", description: "Types", depends_on: [] },
      { id: "task-2", file: "src/validators.ts", action: "create", description: "Validators", depends_on: ["task-1"] },
      { id: "task-3", file: "src/parser.ts", action: "create", description: "Parser", depends_on: ["task-1"] },
      { id: "task-4", file: "src/pipeline.ts", action: "modify", description: "Pipeline", depends_on: ["task-2", "task-3"] }
    ])).tasks;

    const waves = computeWaves(buildDag(tasks));
    expect(waves).toHaveLength(3);
    expect(waves[0]?.map((task) => task.id)).toEqual(["task-1"]);
    expect(waves[1]?.map((task) => task.id)).toEqual(["task-2", "task-3"]);
    expect(waves[2]?.map((task) => task.id)).toEqual(["task-4"]);
  });

  test("runTypecheck ignoriert fehlendes npx in Nicht-Node-Umgebungen", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-scheduler-"));

    try {
      writeFileSync(join(cwd, "tsconfig.json"), '{"compilerOptions":{}}', "utf8");
      runSubprocessMock.mockRejectedValue(new Error("spawn npx ENOENT"));
      await expect(runTypecheck(cwd)).resolves.toBe("");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("isPatchApplied liefert false fuer fehlenden patch", async () => {
    await expect(isPatchApplied(process.cwd(), join(process.cwd(), "missing.diff"))).resolves.toBe(false);
  });

  test("isPatchApplied erkennt bereits angewendeten patch", async () => {
    runSubprocessMock.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
    const cwd = mkdtempSync(join(tmpdir(), "devkit-scheduler-"));

    try {
      const patchPath = join(cwd, "patch.diff");
      writeFileSync(patchPath, "diff --git a/src/a.ts b/src/a.ts\n", "utf8");
      await expect(isPatchApplied(cwd, patchPath)).resolves.toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("checkPatchApplyState unterscheidet applied/unapplied/partial/missing", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-scheduler-"));
    try {
      const patchPath = join(cwd, "patch.diff");
      writeFileSync(patchPath, "diff --git a/src/a.ts b/src/a.ts\n", "utf8");

      await expect(checkPatchApplyState(cwd, join(cwd, "missing.diff"))).resolves.toBe("missing");

      runSubprocessMock.mockReset();
      runSubprocessMock.mockResolvedValueOnce({ exitCode: 0, stdout: "", stderr: "" });
      await expect(checkPatchApplyState(cwd, patchPath)).resolves.toBe("applied");

      runSubprocessMock.mockReset();
      runSubprocessMock.mockResolvedValueOnce({ exitCode: 1, stdout: "", stderr: "" }).mockResolvedValueOnce({ exitCode: 0, stdout: "", stderr: "" });
      await expect(checkPatchApplyState(cwd, patchPath)).resolves.toBe("unapplied");

      runSubprocessMock.mockReset();
      runSubprocessMock.mockResolvedValueOnce({ exitCode: 1, stdout: "", stderr: "" }).mockResolvedValueOnce({ exitCode: 1, stdout: "", stderr: "" });
      await expect(checkPatchApplyState(cwd, patchPath)).resolves.toBe("partial");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("applyPatch nutzt --3way fallback", async () => {
    runSubprocessMock.mockResolvedValueOnce({ exitCode: 1, stdout: "", stderr: "kaputt" }).mockResolvedValueOnce({ exitCode: 0, stdout: "", stderr: "" });
    await expect(applyPatch(process.cwd(), "patch.diff")).resolves.toBe("");
    expect(runSubprocessMock.mock.calls[1]?.[0].args).toEqual(["apply", "--3way", "--whitespace=nowarn", "patch.diff"]);
  });

  test("applyPatch aggregiert primären und fallback-fehler", async () => {
    runSubprocessMock.mockResolvedValueOnce({ exitCode: 1, stdout: "", stderr: "Permission denied" }).mockResolvedValueOnce({ exitCode: 1, stdout: "", stderr: "CONFLICT (content)" });
    await expect(applyPatch(process.cwd(), "patch.diff")).resolves.toBe("Permission denied\nFallback (--3way): CONFLICT (content)");
  });

  test("createTaskWorktree entfernt vorhandenen worktree vor neuem add", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-scheduler-"));
    const taskPath = join(cwd, ".agent", "worktrees", "run-1", "task-1");
    mkdirSync(taskPath, { recursive: true });
    runSubprocessMock.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });

    try {
      await expect(createTaskWorktree(cwd, "run-1", "task-1")).resolves.toBe(taskPath);
      expect(runSubprocessMock.mock.calls[0]?.[0].args).toEqual(["worktree", "remove", "--force", taskPath]);
      expect(runSubprocessMock.mock.calls[1]?.[0].args).toEqual(["worktree", "add", "--detach", taskPath]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("cleanupTrackedWorktrees entfernt verbliebene worktrees synchron", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-scheduler-"));
    const taskPath = join(cwd, ".agent", "worktrees", "run-1", "task-1");
    mkdirSync(taskPath, { recursive: true });
    runSubprocessMock.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });

    try {
      await createTaskWorktree(cwd, "run-1", "task-1");
      cleanupTrackedWorktrees();
      expect(spawnSyncMock).toHaveBeenCalledWith("git", ["worktree", "remove", "--force", taskPath], { cwd, shell: false, stdio: "ignore" });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
