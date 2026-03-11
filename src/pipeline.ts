/**
 * @fileoverview Pipeline orchestration for plan and implementation runs.
 *
 * @module pipeline
 * @packageDocumentation
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { getConfig, renderConfigTemplate } from "./config/loader.js";
import { saveRun } from "./manifest.js";
import {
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
  type CliRuntime
} from "./pipelinePhases.js";
import { createProgressReporter, type ProgressStream } from "./progress.js";
import { runSubprocess } from "./subprocess.js";

type RoleConfig = ReturnType<typeof getConfig>["defaults"]["roles"];
type PipelineConfig = { roles: RoleConfig };
type PlanTemplate = { name: string; sections: string[]; criteria: string[] };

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
  type CliRuntime
};

export type PipelineRunOptions = {
  review?: boolean;
  autoFix?: boolean;
  criteria?: string[];
  contextPaths?: string[];
  template?: PlanTemplate;
  structured?: boolean;
  dryRun?: boolean;
  scopePaths?: string[];
  strictScope?: boolean;
  verbose?: boolean;
  outputStream?: ProgressStream;
};
export type BatchConfig = { tasks: string[]; stopOnError?: boolean };
export type BatchResult = {
  total: number;
  successful: number;
  failed: number;
  results: Array<{ task: string; runId: string; status: string }>;
};

function formatReviewSummary(result: ReviewResult): string {
  if (result.criteria.length === 0) {
    return result.passed ? "Review: pass" : "Review: fail";
  }
  const lines = result.criteria.map((entry) => `${entry.name}: ${entry.status}${entry.details ? ` - ${entry.details}` : ""}`);
  return ["Review:", ...lines].join("\n");
}

export async function runBatch(configPath: string): Promise<BatchResult> {
  const absolutePath = resolve(process.cwd(), configPath);
  const parsed = parse(readFileSync(absolutePath, "utf8")) as BatchConfig;
  const tasks = parsed.tasks ?? [];
  const results: Array<{ task: string; runId: string; status: string }> = [];
  let successful = 0;
  let failed = 0;
  let index = 0;
  while (index < tasks.length) {
    const task = tasks[index];
    if (!task) break;
    const runResult = await runPipeline(
      task,
      process.cwd(),
      undefined,
      (message) => process.stderr.write(`${message}\n`),
      { outputStream: process.stderr }
    );
    const status = runResult.success ? "success" : "error";
    results.push({ task, runId: runResult.runId, status });
    if (runResult.success) successful += 1;
    if (!runResult.success) failed += 1;
    if (!runResult.success && parsed.stopOnError) break;
    index += 1;
  }
  return { total: results.length, successful, failed, results };
}

export async function runPipeline(
  task: string,
  cwd: string,
  config?: PipelineConfig,
  onStatus?: (msg: string) => void,
  options: PipelineRunOptions = {}
): Promise<PipelineResult> {
  const statusMessages = getConfig().messages.pipeline.status;
  if (options.dryRun) {
    return runPlanPhase({ task, cwd, config, contextPaths: options.contextPaths, template: options.template, structured: options.structured, dryRun: true, onStatus });
  }
  const resolvedConfig = config ?? { roles: getConfig().defaults.roles };
  const reporter = createProgressReporter({ verbose: Boolean(options.verbose), ...(options.outputStream ? { stream: options.outputStream } : {}), ...(onStatus ? { onStatus } : {}) });
  const startedAt = new Date().toISOString();
  const hasGitRepo = existsSync(join(cwd, ".git"));
  const gitBefore = hasGitRepo ? await runSubprocess({ command: "git", args: ["rev-parse", "HEAD"], cwd }) : null;
  const gitCommitBefore = gitBefore?.exitCode === 0 ? gitBefore.stdout.trim() : "";
  try {
    let pipelineResult = await runPlanPhase({
      task,
      cwd,
      config: resolvedConfig,
      contextPaths: options.contextPaths,
      template: options.template,
      structured: options.structured,
      onStatus,
      reporter
    });
    if (pipelineResult.success) {
      const maxAttempts = options.review && options.autoFix ? 3 : 1;
      let implementResult = await runImplementPhase({ runId: pipelineResult.runId, cwd, config: resolvedConfig, scopePaths: options.scopePaths, strictScope: options.strictScope, onStatus, reporter });
      pipelineResult = implementResult;
      if (implementResult.success) {
        let attempt = 0;
        while (attempt < maxAttempts) {
          if (!options.review) break;
          const reviewResult = await runReviewPhase({
            runId: pipelineResult.runId,
            cwd,
            config: resolvedConfig,
            criteria: options.criteria ?? options.template?.criteria,
            onStatus,
            reporter
          });
          onStatus?.(formatReviewSummary(reviewResult));
          if (reviewResult.success && reviewResult.passed) break;
          if (!options.autoFix || attempt === maxAttempts - 1) {
            const failed = reviewResult.criteria.filter((entry) => entry.status === "fail");
            const failedText = failed.length > 0 ? failed.map((entry) => entry.name).join(", ") : "Review fehlgeschlagen.";
            pipelineResult = { success: false, runId: pipelineResult.runId, planPath: implementResult.planPath, error: `Review fehlgeschlagen: ${failedText}`, ...(implementResult.refinementPath ? { refinementPath: implementResult.refinementPath } : {}) };
            break;
          }
          attempt += 1;
          implementResult = await runImplementPhase({ runId: pipelineResult.runId, cwd, config: resolvedConfig, scopePaths: options.scopePaths, strictScope: options.strictScope, onStatus, reporter });
          pipelineResult = implementResult;
          if (!implementResult.success) break;
        }
      }
      if (pipelineResult.success) onStatus?.(renderConfigTemplate(statusMessages.runSuccess, { planPath: pipelineResult.planPath }));
    }
    const completedAt = new Date().toISOString();
    const gitAfter = hasGitRepo ? await runSubprocess({ command: "git", args: ["rev-parse", "HEAD"], cwd }) : null;
    const gitCommitAfter = gitAfter?.exitCode === 0 ? gitAfter.stdout.trim() : undefined;
    saveRun({
      runId: pipelineResult.runId,
      task,
      status: pipelineResult.success ? "success" : "error",
      startedAt,
      completedAt,
      planPath: pipelineResult.planPath,
      ...(pipelineResult.refinementPath ? { refinementPath: pipelineResult.refinementPath } : {}),
      gitCommitBefore,
      ...(gitCommitAfter ? { gitCommitAfter } : {})
    }, cwd);
    return pipelineResult;
  } finally {
    reporter.dispose();
  }
}
