/**
 * @fileoverview Pipeline orchestration for plan and implementation runs.
 *
 * @module pipeline
 * @packageDocumentation
 */
import { getConfig, renderConfigTemplate } from "./config/loader.js";
import type { PipelineConfig } from "./config/types.js";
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
  const planResult = await runPlanPhase({ task, cwd, config, onStatus });
  if (!planResult.success) {
    return planResult;
  }
  const maxAttempts = options.review && options.autoFix ? 3 : 1;
  let implementResult = await runImplementPhase({ runId: planResult.runId, cwd, config, onStatus });
  if (!implementResult.success) return implementResult;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (!options.review) break;
    const reviewResult = await runReviewPhase({
      runId: planResult.runId,
      cwd,
      config,
      criteria: options.criteria,
      onStatus
    });
    onStatus?.(formatReviewSummary(reviewResult));
    if (reviewResult.success && reviewResult.passed) break;
    if (!options.autoFix || attempt === maxAttempts - 1) {
      const failed = reviewResult.criteria.filter((entry) => entry.status === "fail");
      const failedText = failed.length > 0 ? failed.map((entry) => entry.name).join(", ") : "Review fehlgeschlagen.";
      return { success: false, runId: planResult.runId, planPath: implementResult.planPath, error: `Review fehlgeschlagen: ${failedText}` };
    }
    implementResult = await runImplementPhase({ runId: planResult.runId, cwd, config, onStatus });
    if (!implementResult.success) return implementResult;
  }
  onStatus?.(renderConfigTemplate(statusMessages.runSuccess, { planPath: implementResult.planPath }));
  return implementResult;
}
