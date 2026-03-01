import { getConfig } from "./config/runtime.js";
import type { PipelineConfig } from "./config/types.js";
import type {
  AnyAgentConfig,
  ClaudeAgentConfig,
  CodexAgentConfig
} from "./agents/types.js";

export type PipelineConfigOverrides = {
  roles?: {
    planner?: Partial<AnyAgentConfig>;
    implementer?: Partial<AnyAgentConfig>;
  };
  claude?: Partial<ClaudeAgentConfig>;
  codex?: Partial<CodexAgentConfig>;
};

const loadedDefaults = getConfig().defaults;

export const DEFAULT_CLAUDE_CONFIG: ClaudeAgentConfig = {
  type: "claude",
  ...loadedDefaults.agentPresets.claude
};

export const DEFAULT_CODEX_CONFIG: CodexAgentConfig = {
  type: "codex",
  ...loadedDefaults.agentPresets.codex
};

export const DEFAULTS: PipelineConfig = {
  roles: {
    planner: loadedDefaults.roles.planner,
    implementer: loadedDefaults.roles.implementer
  }
};

export function createAgentConfig(
  type: "claude",
  overrides?: Partial<ClaudeAgentConfig>
): ClaudeAgentConfig;
export function createAgentConfig(
  type: "codex",
  overrides?: Partial<CodexAgentConfig>
): CodexAgentConfig;
export function createAgentConfig(
  type: "claude" | "codex",
  overrides?: Partial<AnyAgentConfig>
): AnyAgentConfig;
export function createAgentConfig(
  type: "claude" | "codex",
  overrides: Partial<AnyAgentConfig> = {}
): AnyAgentConfig {
  if (type === "claude") {
    return {
      ...DEFAULT_CLAUDE_CONFIG,
      ...(overrides as Partial<ClaudeAgentConfig>),
      type: "claude"
    };
  }

  return {
    ...DEFAULT_CODEX_CONFIG,
    ...(overrides as Partial<CodexAgentConfig>),
    type: "codex"
  };
}

function mergeRoleConfig(
  base: AnyAgentConfig,
  override?: Partial<AnyAgentConfig>
): AnyAgentConfig {
  if (!override) {
    return base;
  }

  if (override.type && override.type !== base.type) {
    return createAgentConfig(override.type, override);
  }

  if (base.type === "claude") {
    return {
      ...base,
      ...(override as Partial<ClaudeAgentConfig>),
      type: "claude"
    };
  }

  return {
    ...base,
    ...(override as Partial<CodexAgentConfig>),
    type: "codex"
  };
}

export function mergeConfig(
  overrides: PipelineConfigOverrides = {}
): PipelineConfig {
  const plannerOverride = overrides.roles?.planner ?? (overrides.claude
    ? { type: "claude", ...overrides.claude }
    : undefined);
  const implementerOverride = overrides.roles?.implementer ?? (overrides.codex
    ? { type: "codex", ...overrides.codex }
    : undefined);

  return {
    roles: {
      planner: mergeRoleConfig(DEFAULTS.roles.planner, plannerOverride),
      implementer: mergeRoleConfig(DEFAULTS.roles.implementer, implementerOverride)
    }
  };
}
