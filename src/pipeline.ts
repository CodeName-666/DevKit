/**
 * @fileoverview Pipeline orchestration for plan and implementation runs.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { getConfig, renderConfigTemplate } from "./config/loader.js";
import {
  appendMergeLog,
  createParallelState,
  ensureTaskArtifacts,
  finalizeParallelStatus,
  getGitHead,
  getBlockedDependency,
  getParallelTaskRecord,
  markPendingParallelTasks,
  resolveRunDir,
  saveRun,
  writeParallelState
} from "./runDir.js";
import {
  applyPatch,
  buildDag,
  computeWaves,
  executeTaskWorktree,
  findScopeViolations,
  formatScopeViolation,
  parseStructuredRefinement,
  runTaskPool,
  runTypecheck,
  type StructuredTask,
  type TaskExecutionResult
} from "./scheduler.js";
import { createProgressReporter, type ProgressStream } from "./progress.js";
import {
  buildTaskImplPrompt,
  runImplementPhase,
  runPlanPhase,
  runReviewPhase,
  runReplanPhase,
  type CliRuntime,
  type ImplementOptions,
  type ImplementResult,
  type PlanOptions,
  type PlanResult,
  type PipelineResult,
  type ReplanOptions,
  type ReplanResult,
  type ReviewOptions,
  type ReviewResult
} from "./pipelinePhases.js";

type RoleConfig = ReturnType<typeof getConfig>["defaults"]["roles"];
type PipelineConfig = { roles: RoleConfig };
type PlanTemplate = { name: string; sections: string[]; criteria: string[] };
type ParallelImplementOptions = ImplementOptions & { concurrency?: number };
type BatchConfig = { tasks: string[]; stopOnError?: boolean };
type BatchResult = { total: number; successful: number; failed: number; results: Array<{ task: string; runId: string; status: string }> };

export {
  runImplementPhase,
  runPlanPhase,
  runReviewPhase,
  runReplanPhase,
  type ImplementOptions,
  type ImplementResult,
  type PlanOptions,
  type PlanResult,
  type PipelineResult,
  type ReviewOptions,
  type ReviewResult,
  type ReplanOptions,
  type ReplanResult,
  type CliRuntime,
  type ParallelImplementOptions,
  type BatchResult
};

export type PipelineRunOptions = {
  review?: boolean;
  autoFix?: boolean;
  criteria?: string[];
  contextPaths?: string[];
  template?: PlanTemplate;
  structured?: boolean;
  parallel?: boolean;
  concurrency?: number;
  dryRun?: boolean;
  scopePaths?: string[];
  strictScope?: boolean;
  verbose?: boolean;
  outputStream?: ProgressStream;
};

function resolveCliRuntime(): CliRuntime {
  return process.platform === "win32" || (process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME)) ? "windows-cmd" : "native";
}

function adaptPathForRuntime(filePath: string, runtime: CliRuntime): string {
  if (runtime !== "windows-cmd") return filePath;
  if (/^[A-Za-z]:[\\/]/.test(filePath)) return filePath;
  const mappedPath = /^\/mnt\/([A-Za-z])\/(.*)$/.exec(filePath);
  if (!mappedPath) return filePath;
  return `${mappedPath[1]?.toUpperCase()}:\\${(mappedPath[2] ?? "").replace(/\//g, "\\")}`;
}

function formatReviewSummary(result: ReviewResult): string {
  if (result.criteria.length === 0) return result.passed ? "Review: pass" : "Review: fail";
  return ["Review:", ...result.criteria.map((entry) => `${entry.name}: ${entry.status}${entry.details ? ` - ${entry.details}` : ""}`)].join("\n");
}

export async function runParallelImplementPhase(options: ParallelImplementOptions): Promise<ImplementResult> {
  const runDir = resolveRunDir(options.cwd, options.runId);
  const reporter = options.reporter;
  if (!existsSync(runDir.planPath) || !existsSync(runDir.refinementPath)) return { success: false, status: "error", runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath, error: "Paralleler Modus braucht plan.md und refinement.json." };
  if (!existsSync(join(options.cwd, ".git"))) return { success: false, status: "error", runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath, error: "Paralleler Modus erfordert ein Git-Repository." };
  const refinement = parseStructuredRefinement(readFileSync(runDir.refinementPath, "utf8"));
  const waves = computeWaves(buildDag(refinement.tasks));
  const concurrency = Math.max(1, options.concurrency ?? 3);
  const state = createParallelState(refinement, waves, concurrency);
  writeParallelState(runDir, state);
  appendMergeLog(runDir, `Parallel-Run gestartet (${waves.length} Waves, concurrency=${concurrency})`);
  let waveIndex = 0;
  let halted = false;
  while (waveIndex < waves.length) {
    const waveNumber = waveIndex + 1;
    const wave = state.waves[waveIndex];
    const tasks = waves[waveIndex] ?? [];
    reporter?.startWave?.(waveNumber, waves.length);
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
        reporter?.finishParallelTask?.({ taskId: task.id, file: task.file, status: "skipped", details: reason });
      } else {
        runnable.push(task);
      }
      taskIndex += 1;
    }
    writeParallelState(runDir, state);
    const runtime = resolveCliRuntime();
    const results = await runTaskPool(runnable, concurrency, (task) => {
      const artifacts = ensureTaskArtifacts(runDir, task.id);
      const globalViolations = options.scopePaths?.length ? findScopeViolations([task.file], options.scopePaths, options.cwd) : [];
      if (globalViolations.length > 0) return Promise.resolve({ task, status: "error", durationMs: 0, changedFiles: [], patchPath: artifacts.patchPath, error: formatScopeViolation(globalViolations) } satisfies TaskExecutionResult);
      return executeTaskWorktree({ cwd: options.cwd, runId: options.runId, task, prompt: buildTaskImplPrompt(adaptPathForRuntime(runDir.planPath, runtime), adaptPathForRuntime(runDir.refinementPath, runtime), task), implementerConfig: (options.config ?? { roles: getConfig().defaults.roles }).roles.implementer, stdoutPath: artifacts.stdoutPath, stderrPath: artifacts.stderrPath, patchPath: artifacts.patchPath, ...(reporter ? { reporter } : {}), ...(options.onStatus ? { onStatus: options.onStatus } : {}) });
    });
    let resultIndex = 0;
    while (resultIndex < results.length) {
      const result = results[resultIndex];
      if (!result) break;
      const record = getParallelTaskRecord(state, result.task.id);
      record.status = result.status;
      record.changedFiles = result.changedFiles;
      record.durationMs = result.durationMs;
      if (result.error) record.error = result.error;
      reporter?.finishParallelTask?.({ taskId: result.task.id, file: result.task.file, status: result.status === "success" ? "success" : "error", durationMs: result.durationMs, ...(result.error ? { details: result.error } : {}) });
      resultIndex += 1;
    }
    writeParallelState(runDir, state);
    const successful = results.filter((result) => result?.status === "success");
    const failedInWave = results.some((result) => result?.status === "error") || (wave?.taskIds.length ?? 0) > successful.length;
    if (!wave) break;
    if (successful.length === 0) {
      wave.status = failedInWave ? "error" : "success";
      wave.mergeStatus = "pending";
      wave.typecheckStatus = "pending";
      reporter?.finishWave?.({ index: waveNumber, total: waves.length, status: "error", details: "keine erfolgreichen Tasks" });
      appendMergeLog(runDir, `[wave ${waveNumber}] keine erfolgreichen Tasks`);
      halted = true;
    } else {
      let mergeIndex = 0;
      let mergeError = "";
      while (mergeIndex < successful.length) {
        const result = successful[mergeIndex];
        if (!result) break;
        mergeError = await applyPatch(options.cwd, result.patchPath);
        appendMergeLog(runDir, mergeError === "" ? `[wave ${waveNumber}] ${result.task.id} gemerged` : `[wave ${waveNumber}] ${result.task.id} merge-fehler: ${mergeError}`);
        if (mergeError !== "") {
          const record = getParallelTaskRecord(state, result.task.id);
          record.status = "error";
          record.error = mergeError;
          break;
        }
        mergeIndex += 1;
      }
      if (mergeError !== "") {
        wave.status = "error";
        wave.mergeStatus = "error";
        wave.mergeError = mergeError;
        wave.typecheckStatus = "pending";
        reporter?.finishWave?.({ index: waveNumber, total: waves.length, status: "error", details: mergeError });
        halted = true;
      } else {
        const typecheckError = await runTypecheck(options.cwd);
        appendMergeLog(runDir, typecheckError === "" ? `[wave ${waveNumber}] typecheck ok` : `[wave ${waveNumber}] typecheck-fehler: ${typecheckError}`);
        wave.mergeStatus = "success";
        wave.typecheckStatus = typecheckError === "" ? "success" : "error";
        if (typecheckError !== "") {
          wave.status = "error";
          wave.typecheckError = typecheckError;
          reporter?.finishWave?.({ index: waveNumber, total: waves.length, status: "error", details: typecheckError });
          halted = true;
        } else {
          wave.status = failedInWave ? "partial" : "success";
          reporter?.finishWave?.({ index: waveNumber, total: waves.length, status: failedInWave ? "partial" : "success" });
        }
      }
    }
    writeParallelState(runDir, state);
    if (halted) {
      markPendingParallelTasks(state, waveIndex + 1, `vorherige Wave ${waveNumber} fehlgeschlagen`);
      writeParallelState(runDir, state);
      break;
    }
    waveIndex += 1;
  }
  state.status = finalizeParallelStatus(state);
  writeParallelState(runDir, state);
  const changedFiles = state.tasks.flatMap((task) => task.changedFiles);
  const error = state.status === "success" ? undefined : state.status === "partial" ? "Parallel-Run teilweise fehlgeschlagen. Details siehe waves.json und merge-log.txt." : "Parallel-Run fehlgeschlagen. Details siehe waves.json und merge-log.txt.";
  return { success: state.status === "success", status: state.status, runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath, ...(changedFiles.length > 0 ? { changedFiles } : {}), ...(error ? { error } : {}) };
}

export async function runBatch(configPath: string): Promise<BatchResult> {
  const absolutePath = resolve(process.cwd(), configPath);
  const parsed = parse(readFileSync(absolutePath, "utf8")) as BatchConfig;
  const tasks = parsed.tasks ?? [];
  const results: BatchResult["results"] = [];
  let successful = 0;
  let failed = 0;
  let index = 0;
  while (index < tasks.length) {
    const task = tasks[index];
    if (!task) break;
    const result = await runPipeline(task, process.cwd(), undefined, (message) => process.stderr.write(`${message}\n`), { outputStream: process.stderr });
    results.push({ task, runId: result.runId, status: result.status ?? (result.success ? "success" : "error") });
    if (result.success) successful += 1;
    if (!result.success) failed += 1;
    if (!result.success && parsed.stopOnError) break;
    index += 1;
  }
  return { total: results.length, successful, failed, results };
}

export async function runPipeline(task: string, cwd: string, config?: PipelineConfig, onStatus?: (msg: string) => void, options: PipelineRunOptions = {}): Promise<PipelineResult> {
  const statusMessages = getConfig().messages.pipeline.status;
  if (options.dryRun) return runPlanPhase({ task, cwd, config, contextPaths: options.contextPaths, template: options.template, structured: options.structured, parallel: options.parallel, dryRun: true, onStatus });
  const resolvedConfig = config ?? { roles: getConfig().defaults.roles };
  const reporter = createProgressReporter({ verbose: Boolean(options.verbose), ...(options.outputStream ? { stream: options.outputStream } : {}), ...(onStatus ? { onStatus } : {}) });
  const startedAt = new Date().toISOString();
  const gitCommitBefore = existsSync(join(cwd, ".git")) ? await getGitHead(cwd) : "";
  try {
    let pipelineResult = await runPlanPhase({ task, cwd, config: resolvedConfig, contextPaths: options.contextPaths, template: options.template, structured: options.structured, parallel: options.parallel, onStatus, reporter });
    if (pipelineResult.success) {
      const maxAttempts = options.review && options.autoFix ? 3 : 1;
      let implementResult = options.parallel ? await runParallelImplementPhase({ runId: pipelineResult.runId, cwd, config: resolvedConfig, ...(options.scopePaths ? { scopePaths: options.scopePaths } : {}), ...(options.strictScope !== undefined ? { strictScope: options.strictScope } : {}), ...(options.concurrency !== undefined ? { concurrency: options.concurrency } : {}), ...(onStatus ? { onStatus } : {}), reporter }) : await runImplementPhase({ runId: pipelineResult.runId, cwd, config: resolvedConfig, scopePaths: options.scopePaths, strictScope: options.strictScope, onStatus, reporter });
      pipelineResult = implementResult;
      if (implementResult.success) {
        let attempt = 0;
        while (attempt < maxAttempts) {
          if (!options.review) break;
          const reviewResult = await runReviewPhase({ runId: pipelineResult.runId, cwd, config: resolvedConfig, criteria: options.criteria ?? options.template?.criteria, onStatus, reporter });
          onStatus?.(formatReviewSummary(reviewResult));
          if (reviewResult.success && reviewResult.passed) break;
          if (!options.autoFix || attempt === maxAttempts - 1) {
            const failed = reviewResult.criteria.filter((entry) => entry.status === "fail").map((entry) => entry.name).join(", ") || "Review fehlgeschlagen.";
            pipelineResult = { success: false, status: "error", runId: pipelineResult.runId, planPath: implementResult.planPath, error: `Review fehlgeschlagen: ${failed}`, ...(implementResult.refinementPath ? { refinementPath: implementResult.refinementPath } : {}) };
            break;
          }
          attempt += 1;
          implementResult = options.parallel ? await runParallelImplementPhase({ runId: pipelineResult.runId, cwd, config: resolvedConfig, ...(options.scopePaths ? { scopePaths: options.scopePaths } : {}), ...(options.strictScope !== undefined ? { strictScope: options.strictScope } : {}), ...(options.concurrency !== undefined ? { concurrency: options.concurrency } : {}), ...(onStatus ? { onStatus } : {}), reporter }) : await runImplementPhase({ runId: pipelineResult.runId, cwd, config: resolvedConfig, scopePaths: options.scopePaths, strictScope: options.strictScope, onStatus, reporter });
          pipelineResult = implementResult;
          if (!implementResult.success) break;
        }
      }
      if (pipelineResult.success) onStatus?.(renderConfigTemplate(statusMessages.runSuccess, { planPath: pipelineResult.planPath }));
    }
    saveRun({ runId: pipelineResult.runId, task, status: pipelineResult.status ?? (pipelineResult.success ? "success" : "error"), startedAt, completedAt: new Date().toISOString(), planPath: pipelineResult.planPath, ...(pipelineResult.refinementPath ? { refinementPath: pipelineResult.refinementPath } : {}), gitCommitBefore, ...(gitCommitBefore ? { gitCommitAfter: await getGitHead(cwd) } : {}) }, cwd);
    return pipelineResult;
  } finally {
    reporter.dispose();
  }
}
