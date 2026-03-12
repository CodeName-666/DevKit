/**
 * @fileoverview Default configuration assembly and merge helpers.
 *
 * This module builds agent defaults from YAML presets and merges optional
 * overrides into a pipeline-ready configuration.
 *
 * @module defaults
 * @packageDocumentation
 */
import { getConfig } from "./config/loader.js";
import type { PipelineConfig } from "./config/types.js";
import type {
  AnyAgentConfig,
  ClaudeAgentConfig,
  CodexAgentConfig
} from "./agents/types.js";

/**
 * Optional overrides for pipeline configuration.
 */
export type PipelineConfigOverrides = {
  /** Role-level overrides keyed by planner or implementer. */
  roles?: {
    planner?: Partial<AnyAgentConfig>;
    implementer?: Partial<AnyAgentConfig>;
  };
  /** Shortcut overrides for the Claude role. */
  claude?: Partial<ClaudeAgentConfig>;
  /** Shortcut overrides for the Codex role. */
  codex?: Partial<CodexAgentConfig>;
};

const loadedDefaults = getConfig().defaults;

/**
 * Default Claude configuration with the required discriminator.
 */
export const DEFAULT_CLAUDE_CONFIG: ClaudeAgentConfig = {
  type: "claude",
  ...loadedDefaults.agentPresets.claude
};

/**
 * Default Codex configuration with the required discriminator.
 */
export const DEFAULT_CODEX_CONFIG: CodexAgentConfig = {
  type: "codex",
  ...loadedDefaults.agentPresets.codex
};

/**
 * Default pipeline configuration derived from YAML defaults.
 */
export const DEFAULTS: PipelineConfig = {
  roles: {
    planner: loadedDefaults.roles.planner,
    implementer: loadedDefaults.roles.implementer,
    reviewer: loadedDefaults.roles.reviewer
  }
};

/**
 * Creates a fully typed agent config by applying overrides to defaults.
 *
 * @param type - Agent type discriminator.
 * @param overrides - Optional configuration overrides.
 * @returns A fully populated agent config.
 */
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

/**
 * Merges a role config with optional overrides, respecting type changes.
 */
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

/**
 * Merges user overrides into the default pipeline configuration.
 *
 * @param overrides - Optional overrides for roles or specific providers.
 * @returns The resolved pipeline configuration.
 */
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
      implementer: mergeRoleConfig(DEFAULTS.roles.implementer, implementerOverride),
      reviewer: DEFAULTS.roles.reviewer
    }
  };
}
