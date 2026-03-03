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
  runReplanPhase,
  type ImplementOptions,
  type ImplementResult,
  type PlanOptions,
  type PlanResult,
  type PipelineResult,
  type ReplanOptions,
  type ReplanResult,
  type CliRuntime
} from "./pipelinePhases.js";

export {
  runImplementPhase,
  runPlanPhase,
  runReplanPhase,
  type ImplementOptions,
  type ImplementResult,
  type PlanOptions,
  type PlanResult,
  type PipelineResult,
  type ReplanOptions,
  type ReplanResult,
  type CliRuntime
};

export async function runPipeline(
  task: string,
  cwd: string,
  config?: PipelineConfig,
  onStatus?: (msg: string) => void
): Promise<PipelineResult> {
  const statusMessages = getConfig().messages.pipeline.status;
  const planResult = await runPlanPhase({ task, cwd, config, onStatus });
  if (!planResult.success) {
    return planResult;
  }
  const implementResult = await runImplementPhase({
    runId: planResult.runId,
    cwd,
    config,
    onStatus
  });
  if (!implementResult.success) {
    return implementResult;
  }
  onStatus?.(
    renderConfigTemplate(statusMessages.runSuccess, { planPath: implementResult.planPath })
  );
  return implementResult;
}
