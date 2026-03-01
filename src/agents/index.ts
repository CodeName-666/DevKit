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

function assertNever(value: never): never {
  throw new Error(`Unknown agent type: ${String(value)}`);
}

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

export function isClaudeConfig(config: AnyAgentConfig): config is ClaudeAgentConfig {
  return config.type === "claude";
}

export function isCodexConfig(config: AnyAgentConfig): config is CodexAgentConfig {
  return config.type === "codex";
}
