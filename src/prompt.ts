/**
 * @fileoverview Prompt builders for plan and implementation phases.
 *
 * This module bridges configuration templates with runtime inputs to produce
 * the final prompt strings sent to agents.
 *
 * @module prompt
 * @packageDocumentation
 */
import { getConfig, renderConfigTemplate } from "./config/runtime.js";

/**
 * Input required to build a planning prompt.
 */
export type PlanPromptInput = {
  /** Task description provided by the user. */
  task: string;
  /** Path where the plan output should be written. */
  planPath: string;
  /** Optional list of plan sections to include. */
  sections?: string[];
};

/**
 * Input required to build an implementation prompt.
 */
export type ImplPromptInput = {
  /** Path to the plan file produced by the planner. */
  planPath: string;
};

/**
 * Default plan sections when none are specified in config or input.
 */
export const DEFAULT_PLAN_SECTIONS = getConfig().prompts.plan.defaultSections ?? [];

/**
 * Builds the prompt used for the planning phase.
 *
 * @param input - Planning prompt inputs.
 * @returns The rendered planning prompt.
 */
export function buildPlanPrompt(input: PlanPromptInput): string {
  const promptConfig = getConfig().prompts.plan;
  const sections = input.sections ?? promptConfig.defaultSections ?? DEFAULT_PLAN_SECTIONS;

  return renderConfigTemplate(promptConfig.template, {
    task: input.task,
    planPath: input.planPath,
    sections
  });
}

/**
 * Builds the prompt used for the implementation phase.
 *
 * @param input - Implementation prompt inputs.
 * @returns The rendered implementation prompt.
 */
export function buildImplPrompt(input: ImplPromptInput): string {
  return renderConfigTemplate(getConfig().prompts.impl.template, {
    planPath: input.planPath
  });
}
