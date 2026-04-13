import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  appendMergeLog,
  getParallelTaskRecord,
  readParallelState,
  resolveRunDir,
  resolveTaskArtifacts,
  type ParallelRunState,
  type RunDir
} from "./runDir.js";
import {
  applyPatch,
  isPatchApplied,
  isWslRuntime,
  type StructuredTask,
  type TaskExecutionResult
} from "./scheduler.js";

export type FailureCategory = "merge-conflict" | "new-file-exists" | "permission-denied" | "encoding-error" | "agent-error" | "dependency-failed" | "typecheck-failed" | "unknown";
export type TaskAnalysis = { taskId: string; file: string; status: "success" | "error" | "skipped" | "pending"; wave: number; failureCategory?: FailureCategory; errorMessage?: string; hasPatch: boolean; patchApplied: boolean };
export type ResumeAnalysis = { runId: string; totalTasks: number; succeeded: number; failed: number; skipped: number; pending: number; tasks: TaskAnalysis[]; failureSummary: Record<FailureCategory, string[]> };
export type TaskStrategy = { action: "skip"; reason: string } | { action: "reuse-patch" } | { action: "rerun" } | { action: "rerun-with-context"; context: string } | { action: "direct-write"; reason: string };
export type ResumePlan = { runId: string; strategies: Map<string, TaskStrategy>; summary: string };

function readText(filePath: string): string {
  return existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
}

function normalizeStatus(status: ParallelRunState["tasks"][number]["status"]): TaskAnalysis["status"] {
  return status === "running" ? "pending" : status;
}

function createFailureSummary(): Record<FailureCategory, string[]> {
  return {
    "merge-conflict": [],
    "new-file-exists": [],
    "permission-denied": [],
    "encoding-error": [],
    "agent-error": [],
    "dependency-failed": [],
    "typecheck-failed": [],
    unknown: []
  };
}

function firstNonEmpty(...values: string[]): string | undefined {
  return values.map((value) => value.trim()).find((value) => value !== "");
}

function firstLine(value: string): string {
  return firstNonEmpty(...value.split(/\r?\n/)) ?? "";
}

function mergeLogForTask(mergeLog: string, taskId: string, wave: number): string {
  return mergeLog.split(/\r?\n/).filter((line) => line.includes(taskId) || line.includes(`[wave ${wave}] typecheck`)).join("\n");
}

function hasMojibake(value: string): boolean {
  return /Ã.|Â./.test(value);
}

function getWave(state: ParallelRunState, taskId: string, waveNumber: number) {
  const wave = state.waves[waveNumber - 1];
  if (wave) return wave;
  console.error(`Warnung: Task ${taskId} referenziert ungueltige Wave ${waveNumber}.`);
  return undefined;
}

function preferredLineEnding(absolutePath: string): string {
  const existing = readText(absolutePath);
  if (existing.includes("\r\n")) return "\r\n";
  if (existing.includes("\n")) return "\n";
  return process.platform === "win32" || isWslRuntime() ? "\r\n" : "\n";
}

function normalizeLineEndings(content: string, eol: string): string {
  return content.replace(/\r?\n/g, eol);
}

export function categorizeFailure(error?: string, stderrContent = "", mergeLogContent = "", waveError = ""): FailureCategory {
  const combined = [error ?? "", stderrContent, mergeLogContent, waveError].join("\n");
  if (combined.trim() === "") return "unknown";
  if (/already exists in working directory/i.test(combined)) return "new-file-exists";
  if (/permission denied|unable to unlink/i.test(combined)) return "permission-denied";
  if (/CONFLICT|patch does not apply|does not exist in index/i.test(combined)) return "merge-conflict";
  if (hasMojibake(combined)) return "encoding-error";
  if (/vorherige Wave|abhaengig von|dependency/i.test(combined)) return "dependency-failed";
  if (/typecheck/i.test(combined)) return "typecheck-failed";
  return error || stderrContent || mergeLogContent ? "agent-error" : "unknown";
}

export async function analyzeRunProgress(cwd: string, runId: string): Promise<ResumeAnalysis> {
  const runDir = resolveRunDir(cwd, runId);
  const state = readParallelState(runDir);
  if (!state) throw new Error("waves.json konnte nicht gelesen werden.");
  const mergeLog = readText(runDir.mergeLogPath);
  const failureSummary = createFailureSummary();
  const tasks: TaskAnalysis[] = [];
  let index = 0;
  while (index < state.tasks.length) {
    const task = state.tasks[index];
    if (!task) break;
    const status = normalizeStatus(task.status);
    const artifacts = resolveTaskArtifacts(runDir, task.id);
    const patchContent = readText(artifacts.patchPath);
    const stderrContent = readText(artifacts.stderrPath);
    const wave = getWave(state, task.id, task.wave);
    const mergeContext = mergeLogForTask(mergeLog, task.id, task.wave);
    const failureCategory = status === "success" ? undefined : categorizeFailure(task.error, stderrContent, mergeContext, wave?.typecheckError ?? "");
    const errorMessage = status === "success" ? undefined : firstNonEmpty(task.error ?? "", firstLine(stderrContent), wave?.typecheckError ?? "", firstLine(mergeContext));
    const hasPatch = patchContent.trim() !== "";
    const patchApplied = hasPatch ? await isPatchApplied(cwd, artifacts.patchPath) : false;
    if (failureCategory) failureSummary[failureCategory].push(task.id);
    tasks.push({ taskId: task.id, file: task.file, status, wave: task.wave, ...(failureCategory ? { failureCategory } : {}), ...(errorMessage ? { errorMessage } : {}), hasPatch, patchApplied } satisfies TaskAnalysis);
    index += 1;
  }
  return {
    runId,
    totalTasks: tasks.length,
    succeeded: tasks.filter((task) => task.status === "success").length,
    failed: tasks.filter((task) => task.status === "error").length,
    skipped: tasks.filter((task) => task.status === "skipped").length,
    pending: tasks.filter((task) => task.status === "pending").length,
    tasks,
    failureSummary
  };
}

function decideStrategy(task: TaskAnalysis): TaskStrategy {
  if (task.status === "success") return { action: "skip", reason: "bereits erfolgreich" };
  if (task.patchApplied) return { action: "skip", reason: "Patch bereits im Working Tree" };
  if (task.status === "pending") return { action: "rerun" };
  if (task.status === "skipped" && task.failureCategory === "dependency-failed") return { action: "rerun" };
  if (!task.hasPatch) return { action: "rerun" };
  if (task.failureCategory === "merge-conflict") return { action: "rerun-with-context", context: "Der vorherige Patch passt nicht mehr sauber auf den aktuellen Datei-Stand. Nutze den aktuellen Inhalt der Zieldatei als Quelle der Wahrheit." };
  if (task.failureCategory === "encoding-error") return { action: "rerun-with-context", context: "Die vorherige Ausgabe enthaelt ein Encoding-Problem. Schreibe die Datei sauber in UTF-8 ohne doppelt encodierte Umlaute." };
  if (task.failureCategory === "new-file-exists") return { action: "direct-write", reason: "Die Datei existiert bereits, obwohl der Patch sie als neue Datei anlegen wollte." };
  if (task.failureCategory === "permission-denied") return { action: "direct-write", reason: "git apply scheitert an einem Datei-Lock; direkter Dateischreibpfad ist robuster." };
  return { action: "reuse-patch" };
}

function describeStrategy(strategy: TaskStrategy): string {
  if (strategy.action === "skip") return `skip (${strategy.reason})`;
  if (strategy.action === "rerun-with-context") return "rerun mit aktuellem Datei-Kontext";
  if (strategy.action === "direct-write") return `direct-write (${strategy.reason})`;
  return strategy.action;
}

export function buildResumePlan(analysis: ResumeAnalysis): ResumePlan {
  const strategies = new Map<string, TaskStrategy>();
  analysis.tasks.forEach((task) => {
    strategies.set(task.taskId, decideStrategy(task));
  });
  const lines = [
    `Resume-Analyse fuer Run ${analysis.runId}:`,
    `  ${analysis.totalTasks} Tasks total: ${analysis.succeeded} success, ${analysis.failed} error, ${analysis.skipped} skipped, ${analysis.pending} pending`,
    "",
    "Geplante Resume-Strategien:"
  ];
  analysis.tasks.filter((task) => task.status !== "success").forEach((task) => {
    const strategy = strategies.get(task.taskId) ?? { action: "rerun" } satisfies TaskStrategy;
    lines.push(`  ${task.taskId} [${task.failureCategory ?? task.status}] -> ${describeStrategy(strategy)}`);
  });
  if (lines[lines.length - 1] === "Geplante Resume-Strategien:") lines.push("  Keine offenen Tasks.");
  return { runId: analysis.runId, strategies, summary: lines.join("\n") };
}

function taskResult(state: ParallelRunState, task: StructuredTask, patchPath: string): TaskExecutionResult {
  const record = getParallelTaskRecord(state, task.id);
  return { task, status: "success", durationMs: record.durationMs ?? 0, changedFiles: record.changedFiles.length > 0 ? record.changedFiles : [task.file], patchPath };
}

export async function reuseTaskPatch(cwd: string, runDir: RunDir, state: ParallelRunState, task: StructuredTask): Promise<TaskExecutionResult | null> {
  const { patchPath } = resolveTaskArtifacts(runDir, task.id);
  if (readText(patchPath).trim() === "") return null;
  if (!await isPatchApplied(cwd, patchPath) && await applyPatch(cwd, patchPath) !== "") return null;
  const record = getParallelTaskRecord(state, task.id);
  record.status = "success";
  delete record.error;
  return taskResult(state, task, patchPath);
}

function parseDirectWritePatch(patchContent: string): Array<{ path: string; content: string }> {
  return patchContent.split(/^diff --git /m).filter(Boolean).map((block) => `diff --git ${block}`).map((block) => {
    if (!/new file mode /m.test(block)) throw new Error("direct-write unterstuetzt nur new-file patches.");
    const pathMatch = /^\+\+\+\s+b\/(.+)$/m.exec(block);
    if (!pathMatch?.[1]) throw new Error("Patch-Zielpfad konnte nicht gelesen werden.");
    const content: string[] = [];
    let inHunk = false;
    let omitTrailingNewline = false;
    block.split(/\r?\n/).forEach((line) => {
      if (line.startsWith("@@")) {
        inHunk = true;
        return;
      }
      if (!inHunk) return;
      if (line === "\\ No newline at end of file") {
        omitTrailingNewline = true;
        return;
      }
      if (line.startsWith("+") && !line.startsWith("+++")) content.push(line.slice(1));
      else if (line.startsWith("-") && !line.startsWith("---")) throw new Error("Patch enthaelt entfernte Zeilen und ist nicht direct-write-faehig.");
      else if (line.startsWith(" ")) content.push(line.slice(1));
    });
    const body = content.join("\n");
    return { path: pathMatch[1], content: omitTrailingNewline || body === "" ? body : `${body}\n` };
  });
}

export function applyPatchDirect(cwd: string, patchPath: string): string {
  try {
    const files = parseDirectWritePatch(readText(patchPath));
    files.forEach((file) => {
      const absolutePath = resolve(cwd, file.path);
      mkdirSync(dirname(absolutePath), { recursive: true });
      writeFileSync(absolutePath, normalizeLineEndings(file.content, preferredLineEnding(absolutePath)), "utf8");
    });
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "direct-write fehlgeschlagen";
  }
}

export async function applyTaskPatchDirect(cwd: string, runDir: RunDir, state: ParallelRunState, task: StructuredTask): Promise<TaskExecutionResult | null> {
  const { patchPath } = resolveTaskArtifacts(runDir, task.id);
  if (readText(patchPath).trim() === "") return null;
  let record: ReturnType<typeof getParallelTaskRecord>;
  try {
    record = getParallelTaskRecord(state, task.id);
  } catch (error) {
    appendMergeLog(runDir, `[resume] ${task.id} direct-write abgebrochen: ${error instanceof Error ? error.message : "State fehlt"}`);
    return null;
  }
  const directWriteError = applyPatchDirect(cwd, patchPath);
  if (directWriteError !== "") {
    appendMergeLog(runDir, `[resume] ${task.id} direct-write-fehler: ${directWriteError}`);
    return null;
  }
  record.status = "success";
  delete record.error;
  return taskResult(state, task, patchPath);
}

export function buildResumeTaskContext(cwd: string, filePath: string, note: string): string {
  const absolutePath = resolve(cwd, filePath);
  if (!existsSync(absolutePath)) return note;
  const content = readText(absolutePath);
  const preview = content.length > 4_000 ? `${content.slice(0, 4_000)}\n...[truncated]` : content;
  return `${note}\n\nAktueller Datei-Stand (${filePath}):\n${preview}`;
}
