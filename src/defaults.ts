import { getConfig } from "./config/runtime.js";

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

const loadedDefaults = getConfig().defaults;

export const DEFAULTS: PipelineConfig = loadedDefaults;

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
