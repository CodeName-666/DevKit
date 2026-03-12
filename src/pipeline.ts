/**
 * @fileoverview Pipeline orchestration for plan and implementation runs.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { getConfig, renderConfigTemplate } from "./config/loader.js";
import { getGitHead, saveRun } from "./runDir.js";
import { createProgressReporter, type ProgressStream } from "./progress.js";
import {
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
import { runParallelImplementPhase, type ParallelImplementOptions, runResumePhase, type ResumeOptions } from "./parallelPipeline.js";

type RoleConfig = ReturnType<typeof getConfig>["defaults"]["roles"];
type PipelineConfig = { roles: RoleConfig };
type PlanTemplate = { name: string; sections: string[]; criteria: string[] };
type BatchConfig = { tasks: string[]; stopOnError?: boolean };
type BatchResult = { total: number; successful: number; failed: number; results: Array<{ task: string; runId: string; status: string }> };

export {
  runParallelImplementPhase,
  runResumePhase,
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
  type ResumeOptions,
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

function formatReviewSummary(result: ReviewResult): string {
  if (result.criteria.length === 0) return result.passed ? "Review: pass" : "Review: fail";
  return ["Review:", ...result.criteria.map((entry) => `${entry.name}: ${entry.status}${entry.details ? ` - ${entry.details}` : ""}`)].join("\n");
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
