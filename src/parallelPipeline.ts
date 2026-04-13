import { existsSync, readFileSync } from "node:fs";
import { getConfig } from "./config/loader.js";
import {
  appendMergeLog,
  createParallelState,
  ensureTaskArtifacts,
  finalizeParallelStatus,
  getBlockedDependency,
  findGitRoot,
  getGitHead,
  getParallelTaskRecord,
  getResumableTasks,
  getRun,
  isResumableRun,
  markPendingParallelTasks,
  readParallelState,
  resetTaskStatus,
  resetWaveStatus,
  resolveRunDir,
  saveRun,
  writeParallelState,
  type ParallelRunState
} from "./runDir.js";
import {
  analyzeRunProgress,
  applyTaskPatchDirect,
  buildResumePlan,
  buildResumeTaskContext,
  reuseTaskPatch
} from "./resumeAnalyzer.js";
import {
  applyPatch,
  buildDag,
  checkPatchApplyState,
  computeWaves,
  executeTaskWorktree,
  findScopeViolations,
  formatScopeViolation,
  parseStructuredRefinement,
  resolveCliRuntime,
  runTaskPool,
  runTypecheck,
  type StructuredTask,
  type TaskExecutionResult
} from "./scheduler.js";
import { buildTaskImplPrompt, type ImplementOptions, type ImplementResult } from "./pipelinePhases.js";
type RoleConfig = ReturnType<typeof getConfig>["defaults"]["roles"];
type PipelineConfig = { roles: RoleConfig };
type ParallelReporter = NonNullable<ImplementOptions["reporter"]>;
export type ParallelImplementOptions = ImplementOptions & { concurrency?: number; skipTypecheck?: boolean };
export type ResumeOptions = { runId: string; cwd: string; config?: PipelineConfig; concurrency?: number; skipTypecheck?: boolean; verbose?: boolean; onStatus?: (msg: string) => void; reporter?: ParallelReporter };
function adaptPathForRuntime(filePath: string, runtime: "native" | "windows-cmd"): string {
  if (runtime !== "windows-cmd" || /^[A-Za-z]:[\\/]/.test(filePath)) return filePath;
  const mappedPath = /^\/mnt\/([A-Za-z])\/(.*)$/.exec(filePath);
  return mappedPath ? `${mappedPath[1]?.toUpperCase()}:\\${(mappedPath[2] ?? "").replace(/\//g, "\\")}` : filePath;
}
function resolvedConfig(config?: PipelineConfig): PipelineConfig { return config ?? { roles: getConfig().defaults.roles }; }
function waveRecords(state: ParallelRunState, waveNumber: number) { return state.tasks.filter((task) => task.wave === waveNumber); }
function waveStatus(state: ParallelRunState, waveNumber: number): "success" | "partial" | "error" {
  const records = waveRecords(state, waveNumber);
  const hasFailure = records.some((task) => task.status === "error" || task.status === "skipped");
  return hasFailure ? (records.some((task) => task.status === "success") ? "partial" : "error") : "success";
}
async function runWaveTasks(options: { cwd: string; runId: string; runDir: ReturnType<typeof resolveRunDir>; config?: PipelineConfig; scopePaths?: string[]; tasks: StructuredTask[]; concurrency: number; extraContextByTask?: Map<string, string>; reporter?: ParallelReporter; onStatus?: (msg: string) => void }): Promise<TaskExecutionResult[]> {
  const runtime = resolveCliRuntime();
  const config = resolvedConfig(options.config);
  return runTaskPool(options.tasks, options.concurrency, (task) => {
    const artifacts = ensureTaskArtifacts(options.runDir, task.id);
    const globalViolations = options.scopePaths?.length ? findScopeViolations([task.file], options.scopePaths, options.cwd) : [];
    if (globalViolations.length > 0) return Promise.resolve({ task, status: "error", durationMs: 0, changedFiles: [], patchPath: artifacts.patchPath, error: formatScopeViolation(globalViolations) } satisfies TaskExecutionResult);
    return executeTaskWorktree({
      cwd: options.cwd,
      runId: options.runId,
      task,
      prompt: buildTaskImplPrompt(adaptPathForRuntime(options.runDir.planPath, runtime), adaptPathForRuntime(options.runDir.refinementPath, runtime), task, options.extraContextByTask?.get(task.id)),
      implementerConfig: config.roles.implementer,
      stdoutPath: artifacts.stdoutPath,
      stderrPath: artifacts.stderrPath,
      patchPath: artifacts.patchPath,
      ...(options.reporter ? { reporter: options.reporter } : {}),
      ...(options.onStatus ? { onStatus: options.onStatus } : {})
    });
  });
}
function storeWaveResults(state: ParallelRunState, results: TaskExecutionResult[], reporter?: ParallelReporter): void {
  let index = 0;
  while (index < results.length) {
    const result = results[index];
    if (!result) break;
    const record = state.tasks.find((entry) => entry.id === result.task.id);
    if (!record) { index += 1; continue; }
    record.status = result.status;
    record.changedFiles = result.changedFiles;
    record.durationMs = result.durationMs;
    if (result.error) record.error = result.error;
    else delete record.error;
    reporter?.finishParallelTask?.({ taskId: result.task.id, file: result.task.file, status: result.status === "success" ? "success" : "error", durationMs: result.durationMs, ...(result.error ? { details: result.error } : {}) });
    index += 1;
  }
}

async function computeMergeError(cwd: string, patchPath: string): Promise<{ skip: boolean; error: string }> {
  const applyState = await checkPatchApplyState(cwd, patchPath);
  if (applyState === "applied") return { skip: true, error: "" };
  if (applyState === "partial") return { skip: false, error: "Patch nur teilweise angewendet - manuelle Konfliktaufloesung erforderlich" };
  if (applyState === "missing") return { skip: false, error: `Patch fehlt: ${patchPath}` };
  return { skip: false, error: await applyPatch(cwd, patchPath) };
}
async function mergeWaveResults(cwd: string, runDir: ReturnType<typeof resolveRunDir>, waveNumber: number, state: ParallelRunState, results: TaskExecutionResult[]): Promise<string> {
  let index = 0;
  while (index < results.length) {
    const result = results[index];
    if (result?.status !== "success") { index += 1; continue; }
    const outcome = await computeMergeError(cwd, result.patchPath);
    appendMergeLog(runDir, outcome.skip ? `[wave ${waveNumber}] ${result.task.id} bereits gemerged, uebersprungen` : outcome.error === "" ? `[wave ${waveNumber}] ${result.task.id} gemerged` : `[wave ${waveNumber}] ${result.task.id} merge-fehler: ${outcome.error}`);
    if (outcome.error !== "") { const record = getParallelTaskRecord(state, result.task.id); record.status = "error"; record.error = outcome.error; return outcome.error; }
    index += 1;
  }
  return "";
}

async function finalizeWave(options: { cwd: string; runDir: ReturnType<typeof resolveRunDir>; state: ParallelRunState; waveNumber: number; totalWaves: number; results: TaskExecutionResult[]; skipTypecheck?: boolean; reporter?: ParallelReporter }): Promise<boolean> {
  const wave = options.state.waves[options.waveNumber - 1];
  if (!wave) return true;
  const successful = options.results.filter((result) => result?.status === "success");
  if (successful.length === 0) {
    wave.status = waveStatus(options.state, options.waveNumber);
    wave.mergeStatus = waveRecords(options.state, options.waveNumber).some((task) => task.status === "success") ? "success" : "pending";
    wave.typecheckStatus = "pending";
    options.reporter?.finishWave?.({ index: options.waveNumber, total: options.totalWaves, status: wave.status, ...(wave.status === "error" ? { details: "keine erfolgreichen Tasks" } : {}) });
    if (wave.status === "error") appendMergeLog(options.runDir, `[wave ${options.waveNumber}] keine erfolgreichen Tasks`);
    return wave.status !== "success";
  }
  const mergeError = await mergeWaveResults(options.cwd, options.runDir, options.waveNumber, options.state, options.results);
  if (mergeError !== "") {
    wave.status = waveStatus(options.state, options.waveNumber);
    wave.mergeStatus = "error";
    wave.mergeError = mergeError;
    wave.typecheckStatus = "pending";
    options.reporter?.finishWave?.({ index: options.waveNumber, total: options.totalWaves, status: "error", details: mergeError });
    return true;
  }
  delete wave.mergeError;
  wave.mergeStatus = "success";
  if (options.skipTypecheck) {
    appendMergeLog(options.runDir, `[wave ${options.waveNumber}] typecheck uebersprungen`);
    delete wave.typecheckError;
    wave.typecheckStatus = "success";
  } else {
    const typecheckError = await runTypecheck(options.cwd);
    appendMergeLog(options.runDir, typecheckError === "" ? `[wave ${options.waveNumber}] typecheck ok` : `[wave ${options.waveNumber}] typecheck-fehler: ${typecheckError}`);
    wave.typecheckStatus = typecheckError === "" ? "success" : "error";
    if (typecheckError !== "") {
      wave.status = "error";
      wave.typecheckError = typecheckError;
      options.reporter?.finishWave?.({ index: options.waveNumber, total: options.totalWaves, status: "error", details: typecheckError });
      return true;
    }
    delete wave.typecheckError;
  }
  wave.status = waveStatus(options.state, options.waveNumber);
  options.reporter?.finishWave?.({ index: options.waveNumber, total: options.totalWaves, status: wave.status });
  return wave.status !== "success";
}

function resultFromState(runDir: ReturnType<typeof resolveRunDir>, state: ParallelRunState): ImplementResult {
  const changedFiles = state.tasks.flatMap((task) => task.changedFiles);
  const error = state.status === "success" ? undefined : state.status === "partial" ? "Parallel-Run teilweise fehlgeschlagen. Details siehe waves.json und merge-log.txt." : "Parallel-Run fehlgeschlagen. Details siehe waves.json und merge-log.txt.";
  return { success: state.status === "success", status: state.status, runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath, ...(changedFiles.length > 0 ? { changedFiles } : {}), ...(error ? { error } : {}) };
}

async function persistRunSummary(runId: string, cwd: string, status: ParallelRunState["status"], refinementGoal: string, runDir: ReturnType<typeof resolveRunDir>): Promise<void> {
  const existingRun = getRun(runId, cwd);
  const gitCommitAfter = (await findGitRoot(cwd)) ? await getGitHead(cwd) : existingRun?.gitCommitAfter ?? "";
  saveRun({ runId, task: existingRun?.task ?? refinementGoal, status, startedAt: existingRun?.startedAt ?? new Date().toISOString(), completedAt: new Date().toISOString(), planPath: existingRun?.planPath ?? runDir.planPath, refinementPath: existingRun?.refinementPath ?? runDir.refinementPath, gitCommitBefore: existingRun?.gitCommitBefore ?? gitCommitAfter, ...(gitCommitAfter ? { gitCommitAfter } : {}) }, cwd);
}

export async function runParallelImplementPhase(options: ParallelImplementOptions): Promise<ImplementResult> {
  const runDir = resolveRunDir(options.cwd, options.runId);
  if (!existsSync(runDir.planPath) || !existsSync(runDir.refinementPath)) return { success: false, status: "error", runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath, error: "Paralleler Modus braucht plan.md und refinement.json." };
  if (existsSync(runDir.wavesPath)) return { success: false, status: "error", runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath, error: `Run ${options.runId} hat bereits einen Parallel-State. Verwende 'devkit resume ${options.runId}' zum Fortsetzen.` };
  const gitRoot = await findGitRoot(options.cwd);
  if (!gitRoot) return { success: false, status: "error", runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath, error: "Paralleler Modus erfordert ein Git-Repository." };
  const refinement = parseStructuredRefinement(readFileSync(runDir.refinementPath, "utf8"));
  const waves = computeWaves(buildDag(refinement.tasks));
  const concurrency = Math.max(1, options.concurrency ?? 3);
  const state = createParallelState(refinement, waves, concurrency);
  writeParallelState(runDir, state);
  appendMergeLog(runDir, `Parallel-Run gestartet (${waves.length} Waves, concurrency=${concurrency})`);
  let waveIndex = 0;
  while (waveIndex < waves.length) {
    const waveNumber = waveIndex + 1;
    const tasks = waves[waveIndex] ?? [];
    options.reporter?.startWave?.(waveNumber, waves.length);
    const runnable: StructuredTask[] = [];
    let taskIndex = 0;
    while (taskIndex < tasks.length) {
      const task = tasks[taskIndex];
      if (!task) break;
      const reason = getBlockedDependency(task, state);
      if (reason !== "") {
        const record = getParallelTaskRecord(state, task.id);
        record.status = "skipped";
        record.error = reason;
        options.reporter?.finishParallelTask?.({ taskId: task.id, file: task.file, status: "skipped", details: reason });
      } else runnable.push(task);
      taskIndex += 1;
    }
    writeParallelState(runDir, state);
    const results = await runWaveTasks({ cwd: options.cwd, runId: options.runId, runDir, tasks: runnable, concurrency, ...(options.config ? { config: options.config } : {}), ...(options.scopePaths ? { scopePaths: options.scopePaths } : {}), ...(options.reporter ? { reporter: options.reporter } : {}), ...(options.onStatus ? { onStatus: options.onStatus } : {}) });
    storeWaveResults(state, results, options.reporter);
    writeParallelState(runDir, state);
    if (await finalizeWave({ cwd: options.cwd, runDir, state, waveNumber, totalWaves: waves.length, results, ...(options.skipTypecheck !== undefined ? { skipTypecheck: options.skipTypecheck } : {}), ...(options.reporter ? { reporter: options.reporter } : {}) })) {
      markPendingParallelTasks(state, waveIndex + 1, `vorherige Wave ${waveNumber} fehlgeschlagen`);
      writeParallelState(runDir, state);
      break;
    }
    writeParallelState(runDir, state);
    waveIndex += 1;
  }
  state.status = finalizeParallelStatus(state);
  writeParallelState(runDir, state);
  return resultFromState(runDir, state);
}

export async function runResumePhase(options: ResumeOptions): Promise<ImplementResult> {
  const runDir = resolveRunDir(options.cwd, options.runId);
  const resumable = isResumableRun(runDir);
  if (!resumable.resumable) return { success: false, status: "error", runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath, error: resumable.reason ?? "Run ist nicht resumable." };
  const gitRoot = await findGitRoot(options.cwd);
  if (!gitRoot) return { success: false, status: "error", runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath, error: "Resume erfordert ein Git-Repository." };
  const state = readParallelState(runDir);
  if (!state) return { success: false, status: "error", runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath, error: "waves.json konnte nicht gelesen werden." };
  const refinement = parseStructuredRefinement(readFileSync(runDir.refinementPath, "utf8"));
  const waves = computeWaves(buildDag(refinement.tasks));
  const concurrency = Math.max(1, options.concurrency ?? state.concurrency ?? 3);
  const analysis = await analyzeRunProgress(options.cwd, options.runId);
  const plan = buildResumePlan(analysis);
  state.concurrency = concurrency;
  appendMergeLog(runDir, `Resume gestartet (concurrency=${concurrency}${options.skipTypecheck ? ", skip-typecheck" : ""})`);
  options.onStatus?.(plan.summary);
  let waveIndex = 0;
  while (waveIndex < waves.length) {
    const waveNumber = waveIndex + 1;
    const tasks = waves[waveIndex] ?? [];
    const resumableTasks = getResumableTasks(state, tasks);
    if (resumableTasks.length === 0) {
      waveIndex += 1;
      continue;
    }
    options.reporter?.startWave?.(waveNumber, waves.length);
    const resolvedResults: TaskExecutionResult[] = [];
    const rerunTasks: StructuredTask[] = [];
    const extraContextByTask = new Map<string, string>();
    resetWaveStatus(state, waveNumber);
    let taskIndex = 0;
    while (taskIndex < resumableTasks.length) {
      const task = resumableTasks[taskIndex];
      if (!task) break;
      const strategy = plan.strategies.get(task.id);
      if (strategy?.action === "direct-write") {
        const directWrite = await applyTaskPatchDirect(options.cwd, runDir, state, task);
        if (directWrite) resolvedResults.push(directWrite);
        else {
          extraContextByTask.set(task.id, buildResumeTaskContext(options.cwd, task.file, `Direct-write konnte den vorhandenen Patch nicht anwenden. ${strategy.reason}`));
          rerunTasks.push(task);
        }
      } else if (strategy?.action === "rerun-with-context") {
        extraContextByTask.set(task.id, buildResumeTaskContext(options.cwd, task.file, strategy.context));
        rerunTasks.push(task);
      } else if (strategy?.action === "rerun") rerunTasks.push(task);
      else {
        const reused = await reuseTaskPatch(options.cwd, runDir, state, task);
        if (reused) resolvedResults.push(reused);
        else rerunTasks.push(task);
      }
      taskIndex += 1;
    }
    if (rerunTasks.length > 0) resetTaskStatus(state, rerunTasks.map((task) => task.id));
    writeParallelState(runDir, state);
    const rerunResults = rerunTasks.length === 0 ? [] : await runWaveTasks({ cwd: options.cwd, runId: options.runId, runDir, tasks: rerunTasks, concurrency, ...(extraContextByTask.size > 0 ? { extraContextByTask } : {}), ...(options.config ? { config: options.config } : {}), ...(options.reporter ? { reporter: options.reporter } : {}), ...(options.onStatus ? { onStatus: options.onStatus } : {}) });
    storeWaveResults(state, rerunResults, options.reporter);
    const results = [...resolvedResults, ...rerunResults];
    writeParallelState(runDir, state);
    if (await finalizeWave({ cwd: options.cwd, runDir, state, waveNumber, totalWaves: waves.length, results, ...(options.skipTypecheck !== undefined ? { skipTypecheck: options.skipTypecheck } : {}), ...(options.reporter ? { reporter: options.reporter } : {}) })) {
      writeParallelState(runDir, state);
      break;
    }
    writeParallelState(runDir, state);
    waveIndex += 1;
  }
  state.status = finalizeParallelStatus(state);
  writeParallelState(runDir, state);
  await persistRunSummary(options.runId, options.cwd, state.status, refinement.goal, runDir);
  return resultFromState(runDir, state);
}
