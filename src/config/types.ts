export type PromptTemplateConfig = {
  template: string;
  defaultSections?: string[];
};

export type DefaultsConfig = {
  claude: {
    allowedTools: string;
    outputFormat: string;
    maxTurns: number;
    sessionPersistence: boolean;
  };
  codex: {
    bypassApprovals: boolean;
  };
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
      maxTurns: string;
      tools: string;
    };
  };
  errors: {
    missingTask: string;
    missingMaxTurns: string;
    invalidMaxTurns: string;
    missingTools: string;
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
    claudeComplete: string;
    codexComplete: string;
    codexNoChanges: string;
    runSuccess: string;
  };
  errors: {
    claudeFailedStatus: string;
    codexFailedStatus: string;
    noPlanCreatedStatus: string;
    pipelineAbortedStatus: string;
    stepFailed: string;
    noPlanCreated: string;
    codexFailed: string;
    codexNoChanges: string;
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
    claudeStdout: string;
    claudeStderr: string;
    codexStdout: string;
    codexStderr: string;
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
