export type PipelineConfig = {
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

export type PipelineConfigOverrides = {
  claude?: Partial<PipelineConfig["claude"]>;
  codex?: Partial<PipelineConfig["codex"]>;
};

export const DEFAULTS: PipelineConfig = {
  claude: {
    allowedTools: "Write,Read,Edit,Bash",
    outputFormat: "json",
    maxTurns: 10,
    sessionPersistence: false
  },
  codex: {
    bypassApprovals: true
  }
};

export function mergeConfig(
  overrides: PipelineConfigOverrides = {}
): PipelineConfig {
  return {
    claude: {
      ...DEFAULTS.claude,
      ...(overrides.claude ?? {})
    },
    codex: {
      ...DEFAULTS.codex,
      ...(overrides.codex ?? {})
    }
  };
}
