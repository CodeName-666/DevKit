import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { getConfig } from "./config/loader.js";
import type { StructuredRefinement, StructuredTask } from "./scheduler.js";
import { runSubprocess, type SubprocessResult } from "./subprocess.js";

export type RunDir = {
  id: string;
  basePath: string;
  planPath: string;
  refinementPath: string;
  configPath: string;
  plannerStdoutPath: string;
  plannerStderrPath: string;
  implementerStdoutPath: string;
  implementerStderrPath: string;
  tasksPath: string;
  wavesPath: string;
  mergeLogPath: string;
};

export type RunEntry = {
  runId: string;
  task: string;
  status: "success" | "partial" | "error" | "aborted";
  startedAt: string;
  completedAt: string;
  planPath: string;
  refinementPath?: string;
  gitCommitBefore: string;
  gitCommitAfter?: string;
};

export type RunManifest = { runs: RunEntry[] };
export type TaskRunStatus = "pending" | "running" | "success" | "error" | "skipped";
export type ParallelTaskRecord = {
  id: string;
  file: string;
  action: string;
  description: string;
  dependsOn: string[];
  wave: number;
  status: TaskRunStatus;
  changedFiles: string[];
  durationMs?: number;
  error?: string;
};
export type ParallelWaveRecord = {
  index: number;
  taskIds: string[];
  status: "pending" | "success" | "partial" | "error";
  mergeStatus: "pending" | "success" | "error";
  mergeError?: string;
  typecheckStatus?: "pending" | "success" | "error";
  typecheckError?: string;
};
export type ParallelRunState = {
  concurrency: number;
  status: "success" | "partial" | "error";
  waves: ParallelWaveRecord[];
  tasks: ParallelTaskRecord[];
};
export type TaskArtifacts = {
  basePath: string;
  stdoutPath: string;
  stderrPath: string;
  patchPath: string;
};

function pad(value: number): string {
  return value.toString().padStart(2, "0");
}

function buildRunDir(cwd: string, runId: string): RunDir {
  const paths = getConfig().paths;
  const basePath = resolve(cwd, paths.runDirectory.base, paths.runDirectory.subdir, runId);
  return {
    id: runId,
    basePath,
    planPath: join(basePath, paths.files.plan),
    refinementPath: join(basePath, paths.files.refinement),
    configPath: join(basePath, paths.files.config),
    plannerStdoutPath: join(basePath, paths.files.plannerStdout),
    plannerStderrPath: join(basePath, paths.files.plannerStderr),
    implementerStdoutPath: join(basePath, paths.files.implementerStdout),
    implementerStderrPath: join(basePath, paths.files.implementerStderr),
    tasksPath: join(basePath, "tasks"),
    wavesPath: join(basePath, "waves.json"),
    mergeLogPath: join(basePath, "merge-log.txt")
  };
}

function getManifestPath(cwd = process.cwd()): string {
  return resolve(cwd, getConfig().paths.manifest);
}

export function formatTimestampId(date: Date = new Date()): string {
  const format = getConfig().paths.runDirectory.timestampFormat;
  const values: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    MM: pad(date.getMonth() + 1),
    DD: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds())
  };
  return format.replace(/YYYY|MM|DD|HH|mm|ss/g, (token) => values[token] ?? token);
}

export function createRunDir(cwd: string): RunDir {
  const runDir = buildRunDir(cwd, formatTimestampId());
  mkdirSync(runDir.basePath, { recursive: true });
  return runDir;
}

export function resolveRunDir(cwd: string, runId: string): RunDir {
  return buildRunDir(cwd, runId);
}

export function resolveTaskArtifacts(runDir: RunDir, taskId: string): TaskArtifacts {
  const basePath = join(runDir.tasksPath, taskId);
  return {
    basePath,
    stdoutPath: join(basePath, "stdout.txt"),
    stderrPath: join(basePath, "stderr.txt"),
    patchPath: join(basePath, "patch.diff")
  };
}

export function ensureTaskArtifacts(runDir: RunDir, taskId: string): TaskArtifacts {
  const artifacts = resolveTaskArtifacts(runDir, taskId);
  mkdirSync(artifacts.basePath, { recursive: true });
  return artifacts;
}

export function loadManifest(cwd = process.cwd()): RunManifest {
  const manifestPath = getManifestPath(cwd);
  if (!existsSync(manifestPath)) return { runs: [] };
  try {
    return JSON.parse(readFileSync(manifestPath, "utf8")) as RunManifest;
  } catch {
    console.error(`Warnung: manifest.json ist korrupt (${manifestPath}). Leeres Manifest wird verwendet.`);
    return { runs: [] };
  }
}

export function saveRun(run: RunEntry, cwd = process.cwd()): void {
  const manifestPath = getManifestPath(cwd);
  const manifest = loadManifest(cwd);
  const existingIndex = manifest.runs.findIndex((entry) => entry.runId === run.runId);
  if (existingIndex >= 0) manifest.runs[existingIndex] = run;
  else manifest.runs.push(run);
  mkdirSync(dirname(manifestPath), { recursive: true });
  const tmpPath = manifestPath + ".tmp";
  writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), "utf8");
  renameSync(tmpPath, manifestPath);
}

export function getRun(runId: string, cwd = process.cwd()): RunEntry | undefined {
  return loadManifest(cwd).runs.find((entry) => entry.runId === runId);
}

export function writeParallelState(runDir: RunDir, state: ParallelRunState): void {
  const tmpPath = runDir.wavesPath + ".tmp";
  writeFileSync(tmpPath, JSON.stringify(state, null, 2), "utf8");
  renameSync(tmpPath, runDir.wavesPath);
}

export function readParallelState(runDir: RunDir): ParallelRunState | null {
  if (!existsSync(runDir.wavesPath)) return null;
  try {
    return JSON.parse(readFileSync(runDir.wavesPath, "utf8")) as ParallelRunState;
  } catch {
    console.error(`Warnung: waves.json ist korrupt (${runDir.wavesPath}). State wird ignoriert.`);
    return null;
  }
}

export function createParallelState(refinement: StructuredRefinement, waves: StructuredTask[][], concurrency: number): ParallelRunState {
  return {
    concurrency,
    status: "success",
    waves: waves.map((tasks, index) => ({ index: index + 1, taskIds: tasks.map((task) => task.id), status: "pending", mergeStatus: "pending", typecheckStatus: "pending" })),
    tasks: waves.flatMap((tasks, waveIndex) => tasks.map((task) => ({ id: task.id, file: task.file, action: task.action, description: task.description, dependsOn: task.depends_on, wave: waveIndex + 1, status: "pending", changedFiles: [] })))
  };
}

export function getParallelTaskRecord(state: ParallelRunState, taskId: string): ParallelTaskRecord {
  const record = state.tasks.find((entry) => entry.id === taskId);
  if (!record) throw new Error(`Task fehlt im Parallel-State: ${taskId}`);
  return record;
}

export function getBlockedDependency(task: StructuredTask, state: ParallelRunState): string {
  const dependencyId = task.depends_on.find((currentId) => getParallelTaskRecord(state, currentId).status !== "success");
  return dependencyId ? `abhaengig von ${dependencyId}` : "";
}

export function getResumableTasks(state: ParallelRunState, wave: StructuredTask[]): StructuredTask[] { return wave.filter((task) => { const status = getParallelTaskRecord(state, task.id).status; return (status === "error" || status === "skipped" || status === "pending") && getBlockedDependency(task, state) === ""; }); }

export function resetTaskStatus(state: ParallelRunState, taskIds: string[]): void {
  taskIds.forEach((taskId) => {
    const record = getParallelTaskRecord(state, taskId);
    record.status = "pending";
    record.changedFiles = [];
    delete record.durationMs;
    delete record.error;
  });
}

export function resetWaveStatus(state: ParallelRunState, waveNumber: number): void {
  const wave = state.waves[waveNumber - 1];
  if (!wave) return;
  wave.status = "pending"; wave.mergeStatus = "pending"; wave.typecheckStatus = "pending";
  delete wave.mergeError;
  delete wave.typecheckError;
}

export function isResumableRun(runDir: RunDir): { resumable: boolean; reason?: string } {
  if (!existsSync(runDir.wavesPath)) return { resumable: false, reason: "Resume ist nur fuer Parallel-Runs mit waves.json moeglich." };
  if (!existsSync(runDir.refinementPath)) return { resumable: false, reason: "Resume braucht refinement.json." };
  const state = readParallelState(runDir);
  if (!state) return { resumable: false, reason: "waves.json konnte nicht gelesen werden." };
  if (state.status === "success") return { resumable: false, reason: "Keine fehlgeschlagenen oder uebersprungenen Tasks zum Fortsetzen." };
  return state.tasks.some((task) => task.status === "error" || task.status === "skipped" || task.status === "pending") ? { resumable: true } : { resumable: false, reason: "Keine fehlgeschlagenen oder uebersprungenen Tasks zum Fortsetzen." };
}

export function markPendingParallelTasks(state: ParallelRunState, fromWave: number, details: string): void {
  let waveIndex = fromWave;
  while (waveIndex < state.waves.length) {
    const wave = state.waves[waveIndex];
    wave?.taskIds.forEach((taskId) => {
      const record = getParallelTaskRecord(state, taskId);
      if (record.status === "pending") {
        record.status = "skipped";
        record.error = details;
      }
    });
    if (wave && wave.status === "pending") wave.status = "error";
    waveIndex += 1;
  }
}

export function finalizeParallelStatus(state: ParallelRunState): ParallelRunState["status"] {
  const hasError = state.tasks.some((task) => task.status === "error" || task.status === "skipped") || state.waves.some((wave) => wave.mergeStatus === "error" || wave.typecheckStatus === "error");
  const hasSuccess = state.tasks.some((task) => task.status === "success");
  return hasError ? hasSuccess ? "partial" : "error" : "success";
}

function formatParallelDetails(state: ParallelRunState): string[] {
  const lines = [`Parallel-Status: ${state.status}`, `Concurrency: ${state.concurrency}`];
  state.waves.forEach((wave) => {
    lines.push(`Wave ${wave.index}: ${wave.status} | merge=${wave.mergeStatus} | tsc=${wave.typecheckStatus ?? "n/a"}`);
    state.tasks.filter((task) => task.wave === wave.index).forEach((task) => lines.push(`  - ${task.id} (${task.file}) ${task.status}${task.durationMs !== undefined ? ` ${Math.max(1, Math.round(task.durationMs / 1000))}s` : ""}${task.error ? ` - ${task.error}` : ""}`));
  });
  return lines;
}

export function formatRunDetails(run: RunEntry, cwd = process.cwd()): string {
  const runDir = resolveRunDir(cwd, run.runId);
  const planPath = run.planPath && existsSync(run.planPath) ? run.planPath : runDir.planPath;
  const refinementPath = run.refinementPath && existsSync(run.refinementPath) ? run.refinementPath : existsSync(runDir.refinementPath) ? runDir.refinementPath : "";
  const planContent = existsSync(planPath) ? readFileSync(planPath, "utf8") : "<keine plan.md gefunden>";
  const refinementContent = refinementPath ? readFileSync(refinementPath, "utf8") : "";
  const configContent = existsSync(runDir.configPath) ? readFileSync(runDir.configPath, "utf8") : "<keine config gefunden>";
  const parallelState = readParallelState(runDir);
  const mergeLog = existsSync(runDir.mergeLogPath) ? readFileSync(runDir.mergeLogPath, "utf8").trim() : "";
  return [`Run-ID: ${run.runId}`, `Task: ${run.task}`, `Status: ${run.status}`, `Started: ${run.startedAt}`, `Completed: ${run.completedAt}`, `Plan: ${planPath}`, ...(refinementPath ? [`Refinement: ${refinementPath}`] : []), "", "--- Plan ---", planContent, "", ...(refinementPath ? ["--- Refinement ---", refinementContent, ""] : []), ...(parallelState ? ["--- Parallel ---", ...formatParallelDetails(parallelState), ""] : []), ...(mergeLog ? ["--- Merge Log ---", mergeLog, ""] : []), "--- Config ---", configContent, ""].join("\n");
}

export function appendMergeLog(runDir: RunDir, message: string): void {
  appendFileSync(runDir.mergeLogPath, `${message}\n`, "utf8");
}

export async function getRunDiff(run: RunEntry, cwd = process.cwd()): Promise<SubprocessResult> {
  const range = run.gitCommitAfter ? `${run.gitCommitBefore}..${run.gitCommitAfter}` : run.gitCommitBefore;
  return runSubprocess({ command: "git", args: ["diff", range], cwd });
}

export async function hasUncommittedChanges(cwd = process.cwd()): Promise<boolean> {
  const result = await runSubprocess({
    command: "git",
    args: ["status", "--porcelain", "--untracked-files=all"],
    cwd
  });
  return result.exitCode === 0 && result.stdout.trim() !== "";
}

export async function findGitRoot(cwd = process.cwd()): Promise<string> {
  const result = await runSubprocess({ command: "git", args: ["rev-parse", "--show-toplevel"], cwd });
  return result.exitCode === 0 ? result.stdout.trim().replace(/\//g, sep) : "";
}
export async function getGitHead(cwd = process.cwd()): Promise<string> {
  const result = await runSubprocess({ command: "git", args: ["rev-parse", "HEAD"], cwd });
  return result.exitCode === 0 ? result.stdout.trim() : "";
}

export async function resetToCommit(commit: string, cwd = process.cwd()): Promise<SubprocessResult> {
  return runSubprocess({ command: "git", args: ["reset", "--hard", commit], cwd });
}
