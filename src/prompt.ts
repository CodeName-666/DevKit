import { getConfig, renderConfigTemplate } from "./config/runtime.js";

export type PlanPromptInput = {
  task: string;
  planPath: string;
  sections?: string[];
};

export type ImplPromptInput = {
  planPath: string;
};

export const DEFAULT_PLAN_SECTIONS = getConfig().prompts.plan.defaultSections ?? [];

export function buildPlanPrompt(input: PlanPromptInput): string {
  const promptConfig = getConfig().prompts.plan;
  const sections = input.sections ?? promptConfig.defaultSections ?? DEFAULT_PLAN_SECTIONS;

  return renderConfigTemplate(promptConfig.template, {
    task: input.task,
    planPath: input.planPath,
    sections
  });
}

export function buildImplPrompt(input: ImplPromptInput): string {
  return renderConfigTemplate(getConfig().prompts.impl.template, {
    planPath: input.planPath
  });
}
