/**
 * @fileoverview Pipeline orchestration for plan and implementation runs.
 *
 * @module pipeline
 * @packageDocumentation
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getConfig, renderConfigTemplate } from "./config/loader.js";
import type { PipelineConfig, PlanTemplate } from "./config/types.js";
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
import { runSubprocess } from "./subprocess.js";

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
  dryRun?: boolean;
  scopePaths?: string[];
  strictScope?: boolean;
};

function formatReviewSummary(result: ReviewResult): string {
  if (result.criteria.length === 0) {
    return result.passed ? "Review: pass" : "Review: fail";
  }
  const lines = result.criteria.map((entry) => `${entry.name}: ${entry.status}${entry.details ? ` - ${entry.details}` : ""}`);
  return ["Review:", ...lines].join("\n");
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
    return runPlanPhase({ task, cwd, config, contextPaths: options.contextPaths, template: options.template, dryRun: true, onStatus });
  }
  const startedAt = new Date().toISOString();
  const hasGitRepo = existsSync(join(cwd, ".git"));
  const gitBefore = hasGitRepo ? await runSubprocess({ command: "git", args: ["rev-parse", "HEAD"], cwd }) : null;
  const gitCommitBefore = gitBefore?.exitCode === 0 ? gitBefore.stdout.trim() : "";
  let pipelineResult = await runPlanPhase({ task, cwd, config, contextPaths: options.contextPaths, template: options.template, onStatus });
  if (pipelineResult.success) {
    const maxAttempts = options.review && options.autoFix ? 3 : 1;
    let implementResult = await runImplementPhase({ runId: pipelineResult.runId, cwd, config, scopePaths: options.scopePaths, strictScope: options.strictScope, onStatus });
    pipelineResult = implementResult;
    if (implementResult.success) {
      let attempt = 0;
      while (attempt < maxAttempts) {
        if (!options.review) break;
        const reviewResult = await runReviewPhase({
          runId: pipelineResult.runId,
          cwd,
          config,
          criteria: options.criteria ?? options.template?.criteria,
          onStatus
        });
        onStatus?.(formatReviewSummary(reviewResult));
        if (reviewResult.success && reviewResult.passed) break;
        if (!options.autoFix || attempt === maxAttempts - 1) {
          const failed = reviewResult.criteria.filter((entry) => entry.status === "fail");
          const failedText = failed.length > 0 ? failed.map((entry) => entry.name).join(", ") : "Review fehlgeschlagen.";
          pipelineResult = { success: false, runId: pipelineResult.runId, planPath: implementResult.planPath, error: `Review fehlgeschlagen: ${failedText}` };
          break;
        }
        attempt += 1;
        implementResult = await runImplementPhase({ runId: pipelineResult.runId, cwd, config, scopePaths: options.scopePaths, strictScope: options.strictScope, onStatus });
        pipelineResult = implementResult;
        if (!implementResult.success) break;
      }
    }
    if (pipelineResult.success) {
      onStatus?.(renderConfigTemplate(statusMessages.runSuccess, { planPath: pipelineResult.planPath }));
    }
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
    gitCommitBefore,
    ...(gitCommitAfter ? { gitCommitAfter } : {})
  });
  return pipelineResult;
}
