import type { AnyAgentConfig, ClaudeAgentConfig, CodexAgentConfig } from "../agents/types.js";

export type PromptTemplateConfig = {
  template: string;
  defaultSections?: string[];
};

export type AgentRole = "planner" | "implementer";

export type RoleConfig = {
  planner: AnyAgentConfig;
  implementer: AnyAgentConfig;
};

export type AgentPresetsConfig = {
  claude: Omit<ClaudeAgentConfig, "type">;
  codex: Omit<CodexAgentConfig, "type">;
};

export type DefaultsConfig = {
  roles: RoleConfig;
  agentPresets: AgentPresetsConfig;
};

export type PipelineConfig = {
  roles: RoleConfig;
  claude?: ClaudeAgentConfig;
  codex?: CodexAgentConfig;
};

export type CliMessagesConfig = {
  usage: {
    header: string;
    commands: {
      run: string;
      help: string;
      version: string;
    };
    options: {
      header: string;
      tools: string;
      planner: string;
      implementer: string;
    };
  };
  errors: {
    missingTask: string;
    missingTools: string;
    missingPlanner: string;
    missingImplementer: string;
    unknownOption: string;
    unknownCommand: string;
    pipelineFailed: string;
  };
  success: {
    runComplete: string;
    runId: string;
    planPath: string;
  };
};

export type PipelineMessagesConfig = {
  status: {
    runStarted: string;
    step1: string;
    step2: string;
    plannerComplete: string;
    implementerComplete: string;
    implementerNoChanges: string;
    runSuccess: string;
  };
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

export type MessagesConfig = {
  cli: CliMessagesConfig;
  pipeline: PipelineMessagesConfig;
};

export type PathsConfig = {
  runDirectory: {
    base: string;
    subdir: string;
    timestampFormat: string;
  };
  files: {
    plan: string;
    config: string;
    plannerStdout: string;
    plannerStderr: string;
    implementerStdout: string;
    implementerStderr: string;
  };
};

export type AppConfig = {
  prompts: {
    plan: PromptTemplateConfig;
    impl: PromptTemplateConfig;
  };
  defaults: DefaultsConfig;
  messages: MessagesConfig;
  paths: PathsConfig;
};
