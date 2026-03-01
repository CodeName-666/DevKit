/**
 * @fileoverview Agent construction and type guards.
 *
 * This module centralizes agent instantiation so the pipeline can select
 * providers based on discriminated configuration.
 *
 * @module agents/index
 * @packageDocumentation
 */
import type {
  AgentConfig,
  AgentResult,
  AgentRunOptions,
  AnyAgentConfig,
  ClaudeAgentConfig,
  CliAgent,
  CodexAgentConfig
} from "./types.js";
import { ClaudeAgent } from "./claude.js";
import { CodexAgent } from "./codex.js";

export type {
  AgentConfig,
  AgentResult,
  AgentRunOptions,
  AnyAgentConfig,
  ClaudeAgentConfig,
  CliAgent,
  CodexAgentConfig
};
export { ClaudeAgent, CodexAgent };

/**
 * Exhaustiveness helper for discriminated agent configs.
 */
function assertNever(value: never): never {
  throw new Error(`Unknown agent type: ${String(value)}`);
}

/**
 * Creates a CLI agent instance based on its configuration.
 *
 * @param config - Agent configuration with a provider discriminator.
 * @returns A configured CLI agent implementation.
 */
export function createAgent(config: AnyAgentConfig): CliAgent {
  switch (config.type) {
    case "claude":
      return new ClaudeAgent(config as ClaudeAgentConfig);
    case "codex":
      return new CodexAgent(config as CodexAgentConfig);
    default:
      return assertNever(config);
  }
}

/**
 * Type guard for Claude agent configuration.
 *
 * @param config - Agent configuration to inspect.
 * @returns True when the config is for Claude.
 */
export function isClaudeConfig(config: AnyAgentConfig): config is ClaudeAgentConfig {
  return config.type === "claude";
}

/**
 * Type guard for Codex agent configuration.
 *
 * @param config - Agent configuration to inspect.
 * @returns True when the config is for Codex.
 */
export function isCodexConfig(config: AnyAgentConfig): config is CodexAgentConfig {
  return config.type === "codex";
}
