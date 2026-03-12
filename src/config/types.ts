/**
 * @fileoverview Configuration schema types for DevKit.
 *
 * These types define the shape of YAML-driven configuration so runtime code
 * can rely on typed access after initial parsing.
 *
 * @module config/types
 * @packageDocumentation
 */
import type { AnyAgentConfig, ClaudeAgentConfig, CodexAgentConfig } from "../agents/types.js";

/**
 * Template definition for prompt rendering.
 */
export type PromptTemplateConfig = {
  /** Template string with variable placeholders. */
  template: string;
  /** Optional default sections to include when building prompts. */
  defaultSections?: string[];
};

/**
 * Template definition for plan structure and review criteria.
 */
export type PlanTemplate = {
  name: string;
  sections: string[];
  criteria: string[];
};

/**
 * Named role for a pipeline agent.
 */
export type AgentRole = "planner" | "implementer" | "reviewer";

/**
 * Mapping of roles to agent configuration.
 */
export type RoleConfig = {
  /** Agent configuration used for planning. */
  planner: AnyAgentConfig;
  /** Agent configuration used for implementation. */
  implementer: AnyAgentConfig;
  /** Agent configuration used for review. */
  reviewer: AnyAgentConfig;
};

/**
 * Preset agent configuration defaults per provider.
 */
export type AgentPresetsConfig = {
  /** Default Claude configuration without a type discriminator. */
  claude: Omit<ClaudeAgentConfig, "type">;
  /** Default Codex configuration without a type discriminator. */
  codex: Omit<CodexAgentConfig, "type">;
};

/**
 * Default configuration values applied when user overrides are missing.
 */
export type DefaultsConfig = {
  /** Role mapping defaults for the pipeline. */
  roles: RoleConfig;
  /** Provider-specific agent defaults. */
  agentPresets: AgentPresetsConfig;
};

/**
 * Pipeline configuration assembled for a run.
 */
export type PipelineConfig = {
  /** Resolved role mapping for the pipeline. */
  roles: RoleConfig;
  /** Optional Claude-specific configuration overrides. */
  claude?: ClaudeAgentConfig;
  /** Optional Codex-specific configuration overrides. */
  codex?: CodexAgentConfig;
};

/**
 * Text used for CLI help, errors, and success output.
 */
export type CliMessagesConfig = {
  /** Usage text and option labels. */
  usage: {
    header: string;
    commands: {
      run: string;
      plan: string;
      implement: string;
      replan: string;
      history: string;
      show: string;
      retry: string;
      resume: string;
      diff: string;
      batch: string;
      rollback: string;
      interactive: string;
      help: string;
      version: string;
    };
    options: {
      header: string;
      tools: string;
      planner: string;
      implementer: string;
      plannerModel: string;
      implementerModel: string;
      structured: string;
      parallel: string;
      concurrency: string;
      verbose: string;
      skipTypecheck: string;
      scope: string;
      strictScope: string;
    };
  };
  /** User-facing error messages. */
  errors: {
    missingTask: string;
    missingTools: string;
    missingPlanner: string;
    missingImplementer: string;
    missingPlannerModel: string;
    missingImplementerModel: string;
    missingRunId: string;
    missingFeedback: string;
    missingContext: string;
    missingScope: string;
    missingTemplate: string;
    missingBatchConfig: string;
    parallelRequiresStructured: string;
    invalidConcurrency: string;
    unknownOption: string;
    unknownCommand: string;
    unknownRunId: string;
    pipelineFailed: string;
  };
  /** User-facing success messages. */
  success: {
    runComplete: string;
    runId: string;
    planPath: string;
    planOnly: string;
    implementOnly: string;
    replanStarted: string;
    resumeComplete: string;
  };
};

/**
 * Pipeline status and error messaging.
 */
export type PipelineMessagesConfig = {
  /** Status messages emitted during a run. */
  status: {
    runStarted: string;
    step1: string;
    step2: string;
    plannerComplete: string;
    implementerComplete: string;
    implementerNoChanges: string;
    runSuccess: string;
  };
  /** Error messages emitted when steps fail. */
  errors: {
    plannerFailedStatus: string;
    implementerFailedStatus: string;
    noPlanCreatedStatus: string;
    pipelineAbortedStatus: string;
    stepFailed: string;
    noPlanCreated: string;
    implementerFailed: string;
    implementerNoChanges: string;
    pipelineAborted: string;
    noOutput: string;
  };
};

/**
 * TUI status and prompt messaging.
 */
export type TuiMessagesConfig = {
  /** Intro text for the interactive session. */
  ready: string;
  /** Prompt label for user input. */
  prompt: string;
  /** Success message for a completed run. */
  runComplete: string;
  /** Failure message for a run. */
  runFailed: string;
  /** Prefix for unexpected errors. */
  errorPrefix: string;
  /** Farewell message after exit. */
  goodbye: string;
};

/**
 * Combined messages used by CLI and pipeline output.
 */
export type MessagesConfig = {
  /** CLI-facing messages. */
  cli: CliMessagesConfig;
  /** Pipeline-facing messages. */
  pipeline: PipelineMessagesConfig;
  /** TUI-facing messages. */
  tui: TuiMessagesConfig;
};

/**
 * Paths used for run directories and output files.
 */
export type PathsConfig = {
  /** Run directory naming and placement. */
  runDirectory: {
    base: string;
    subdir: string;
    timestampFormat: string;
  };
  /** Manifest file path for run history. */
  manifest: string;
  /** File names within a run directory. */
  files: {
    plan: string;
    refinement: string;
    config: string;
    plannerStdout: string;
    plannerStderr: string;
    implementerStdout: string;
    implementerStderr: string;
  };
};

/**
 * Root configuration loaded from YAML files.
 */
export type AppConfig = {
  /** Prompt templates for plan and implementation steps. */
  prompts: {
    plan: PromptTemplateConfig;
    impl: PromptTemplateConfig;
    taskImpl: PromptTemplateConfig;
    review: PromptTemplateConfig;
    refine: PromptTemplateConfig;
  };
  /** Default settings applied to runs. */
  defaults: DefaultsConfig;
  /** User-facing CLI and pipeline messages. */
  messages: MessagesConfig;
  /** Output and run directory paths. */
  paths: PathsConfig;
};
