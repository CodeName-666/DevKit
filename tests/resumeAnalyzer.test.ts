import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  analyzeRunProgress,
  applyPatchDirect,
  buildResumePlan,
  categorizeFailure,
  type ResumeAnalysis
} from "../src/resumeAnalyzer.js";
import { resolveRunDir } from "../src/runDir.js";
import { runSubprocess } from "../src/subprocess.js";

vi.mock("../src/subprocess.js", () => ({
  runSubprocess: vi.fn()
}));

const runSubprocessMock = vi.mocked(runSubprocess);

describe("resumeAnalyzer", () => {
  beforeEach(() => {
    runSubprocessMock.mockReset();
  });

  test("categorizeFailure erkennt bekannte Fehlermuster", () => {
    expect(categorizeFailure("patch does not apply")).toBe("merge-conflict");
    expect(categorizeFailure("already exists in working directory")).toBe("new-file-exists");
    expect(categorizeFailure("Permission denied")).toBe("permission-denied");
    expect(categorizeFailure("vorherige Wave 2 fehlgeschlagen")).toBe("dependency-failed");
    expect(categorizeFailure(undefined, "kaputt Ã¼")).toBe("encoding-error");
    expect(categorizeFailure(undefined, "", "", "typecheck fehlgeschlagen")).toBe("typecheck-failed");
  });

  test("analyzeRunProgress liest Task-Artefakte und Patch-Status", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-resume-analysis-"));
    const runId = "2026-03-17_10-00-00";
    const runDir = resolveRunDir(cwd, runId);

    mkdirSync(join(cwd, ".git"), { recursive: true });
    mkdirSync(join(runDir.tasksPath, "task-merge"), { recursive: true });
    mkdirSync(join(runDir.tasksPath, "task-applied"), { recursive: true });
    mkdirSync(join(runDir.tasksPath, "task-skip"), { recursive: true });
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.wavesPath, JSON.stringify({
      concurrency: 2,
      status: "partial",
      waves: [
        { index: 1, taskIds: ["task-merge", "task-applied"], status: "error", mergeStatus: "error", typecheckStatus: "pending" },
        { index: 2, taskIds: ["task-skip"], status: "error", mergeStatus: "pending", typecheckStatus: "pending" }
      ],
      tasks: [
        { id: "task-merge", file: "src/a.ts", action: "modify", description: "A", dependsOn: [], wave: 1, status: "error", changedFiles: ["src/a.ts"], error: "patch does not apply" },
        { id: "task-applied", file: "src/b.ts", action: "modify", description: "B", dependsOn: [], wave: 1, status: "error", changedFiles: ["src/b.ts"], error: "kaputt" },
        { id: "task-skip", file: "src/c.ts", action: "modify", description: "C", dependsOn: ["task-merge"], wave: 2, status: "skipped", changedFiles: [], error: "vorherige Wave 1 fehlgeschlagen" }
      ]
    }), "utf8");
    writeFileSync(join(runDir.tasksPath, "task-merge", "patch.diff"), "diff --git a/src/a.ts b/src/a.ts\n", "utf8");
    writeFileSync(join(runDir.tasksPath, "task-merge", "stderr.txt"), "patch does not apply\n", "utf8");
    writeFileSync(join(runDir.tasksPath, "task-applied", "patch.diff"), "diff --git a/src/b.ts b/src/b.ts\n", "utf8");
    writeFileSync(join(runDir.tasksPath, "task-applied", "stderr.txt"), "kaputt\n", "utf8");
    writeFileSync(runDir.mergeLogPath, "[wave 1] task-merge merge-fehler: patch does not apply\n", "utf8");

    try {
      runSubprocessMock.mockImplementation(async (options) => {
        if (options.command === "git" && options.args[0] === "apply" && options.args.includes("--reverse")) {
          const patchPath = options.args.at(-1) ?? "";
          return { exitCode: patchPath.includes("task-applied") ? 0 : 1, stdout: "", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      });

      const analysis = await analyzeRunProgress(cwd, runId);

      expect(analysis.failed).toBe(2);
      expect(analysis.skipped).toBe(1);
      expect(analysis.tasks.find((task) => task.taskId === "task-merge")).toMatchObject({
        failureCategory: "merge-conflict",
        hasPatch: true,
        patchApplied: false
      });
      expect(analysis.tasks.find((task) => task.taskId === "task-applied")).toMatchObject({
        hasPatch: true,
        patchApplied: true
      });
      expect(analysis.failureSummary["dependency-failed"]).toEqual(["task-skip"]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("buildResumePlan waehlt Strategien pro Fehlerbild", () => {
    const analysis: ResumeAnalysis = {
      runId: "run-1",
      totalTasks: 5,
      succeeded: 1,
      failed: 3,
      skipped: 1,
      pending: 0,
      tasks: [
        { taskId: "task-ok", file: "src/a.ts", status: "success", wave: 1, hasPatch: false, patchApplied: false },
        { taskId: "task-applied", file: "src/b.ts", status: "error", wave: 1, failureCategory: "agent-error", hasPatch: true, patchApplied: true },
        { taskId: "task-conflict", file: "src/c.ts", status: "error", wave: 1, failureCategory: "merge-conflict", hasPatch: true, patchApplied: false },
        { taskId: "task-new", file: "src/d.ts", status: "error", wave: 1, failureCategory: "new-file-exists", hasPatch: true, patchApplied: false },
        { taskId: "task-skip", file: "src/e.ts", status: "skipped", wave: 2, failureCategory: "dependency-failed", hasPatch: false, patchApplied: false }
      ],
      failureSummary: {
        "merge-conflict": ["task-conflict"],
        "new-file-exists": ["task-new"],
        "permission-denied": [],
        "encoding-error": [],
        "agent-error": ["task-applied"],
        "dependency-failed": ["task-skip"],
        "typecheck-failed": [],
        unknown: []
      }
    };

    const plan = buildResumePlan(analysis);

    expect(plan.strategies.get("task-ok")).toEqual({ action: "skip", reason: "bereits erfolgreich" });
    expect(plan.strategies.get("task-applied")).toEqual({ action: "skip", reason: "Patch bereits im Working Tree" });
    expect(plan.strategies.get("task-conflict")).toMatchObject({ action: "rerun-with-context" });
    expect(plan.strategies.get("task-new")).toMatchObject({ action: "direct-write" });
    expect(plan.strategies.get("task-skip")).toEqual({ action: "rerun" });
    expect(plan.summary).toContain("task-conflict [merge-conflict]");
  });

  test("applyPatchDirect schreibt new-file patches direkt", () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-resume-direct-"));
    const patchPath = join(cwd, "patch.diff");
    const targetPath = join(cwd, "src", "new-file.ts");

    writeFileSync(patchPath, [
      "diff --git a/src/new-file.ts b/src/new-file.ts",
      "new file mode 100644",
      "index 0000000..1111111",
      "--- /dev/null",
      "+++ b/src/new-file.ts",
      "@@ -0,0 +1,2 @@",
      "+export const value = 1;",
      "+console.log(value);",
      ""
    ].join("\n"), "utf8");

    try {
      const eol = process.platform === "win32" || (process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME)) ? "\r\n" : "\n";
      expect(applyPatchDirect(cwd, patchPath)).toBe("");
      expect(readFileSync(targetPath, "utf8")).toBe(`export const value = 1;${eol}console.log(value);${eol}`);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("applyPatchDirect normalisiert line endings am Zielpfad", () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-resume-direct-"));
    const patchPath = join(cwd, "patch.diff");
    const targetPath = join(cwd, "src", "new-file.ts");

    mkdirSync(join(cwd, "src"), { recursive: true });
    writeFileSync(targetPath, "const existing = true;\r\n", "utf8");
    writeFileSync(patchPath, [
      "diff --git a/src/new-file.ts b/src/new-file.ts",
      "new file mode 100644",
      "index 0000000..1111111",
      "--- /dev/null",
      "+++ b/src/new-file.ts",
      "@@ -0,0 +1,2 @@",
      "+export const value = 1;",
      "+console.log(value);",
      ""
    ].join("\n"), "utf8");

    try {
      expect(applyPatchDirect(cwd, patchPath)).toBe("");
      expect(readFileSync(targetPath, "utf8")).toBe("export const value = 1;\r\nconsole.log(value);\r\n");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("analyzeRunProgress warnt bei ungueltigem wave-index", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-resume-analysis-"));
    const runId = "2026-03-17_10-00-01";
    const runDir = resolveRunDir(cwd, runId);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    mkdirSync(join(cwd, ".git"), { recursive: true });
    mkdirSync(runDir.basePath, { recursive: true });
    writeFileSync(runDir.wavesPath, JSON.stringify({
      concurrency: 1,
      status: "partial",
      waves: [{ index: 1, taskIds: ["task-1"], status: "pending", mergeStatus: "pending", typecheckStatus: "pending" }],
      tasks: [{ id: "task-1", file: "src/a.ts", action: "modify", description: "A", dependsOn: [], wave: 10, status: "error", changedFiles: [], error: "kaputt" }]
    }), "utf8");

    try {
      runSubprocessMock.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
      const analysis = await analyzeRunProgress(cwd, runId);
      expect(analysis.tasks[0]).toMatchObject({ taskId: "task-1", failureCategory: "agent-error" });
      expect(errorSpy).toHaveBeenCalledWith("Warnung: Task task-1 referenziert ungueltige Wave 10.");
    } finally {
      errorSpy.mockRestore();
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
