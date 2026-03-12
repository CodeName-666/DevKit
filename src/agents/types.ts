/**
 * @fileoverview Agent type definitions and runtime contracts.
 *
 * These types describe how CLI agents are configured and invoked so the
 * pipeline can treat different providers uniformly.
 *
 * @module agents/types
 * @packageDocumentation
 */
import type { CliRuntime } from "../pipeline.js";

/**
 * Output captured from an agent execution.
 */
export type AgentResult = {
  /** Exit code reported by the agent command. */
  exitCode: number;
  /** Combined stdout from the agent execution. */
  stdout: string;
  /** Combined stderr from the agent execution. */
  stderr: string;
};

/**
 * Runtime options passed to an agent invocation.
 */
export type AgentRunOptions = {
  /** Working directory for the agent process. */
  cwd: string;
  /** Input prompt or command text. */
  input: string;
  /** Runtime metadata passed through the pipeline. */
  runtime: CliRuntime;
  /** Optional streaming hook for stdout. */
  onStdoutChunk?: (chunk: string) => void;
  /** Optional streaming hook for stderr. */
  onStderrChunk?: (chunk: string) => void;
};

/**
 * Base configuration shared by all agents.
 */
export type AgentConfig = {
  /** Discriminator for the agent provider. */
  type: "claude" | "codex";
};

/**
 * Configuration specific to the Claude agent.
 */
export type ClaudeAgentConfig = AgentConfig & {
  type: "claude";
  /** Optional model override for the CLI. */
  model?: string;
  /** Optional hard limit for Claude CLI turns. */
  maxTurns?: number;
  /** Tool allowlist passed to the CLI. */
  allowedTools: string;
  /** Output format requested from the planner. */
  outputFormat: string;
  /** Whether to enable session persistence. */
  sessionPersistence: boolean;
};

/**
 * Configuration specific to the Codex agent.
 */
export type CodexAgentConfig = AgentConfig & {
  type: "codex";
  /** Optional model override for the CLI. */
  model?: string;
  /** Optional reasoning effort override for the model. */
  reasoningEffort?: string;
  /** Whether approval prompts should be bypassed. */
  bypassApprovals: boolean;
};

/**
 * Discriminated union of supported agent configurations.
 */
export type AnyAgentConfig = ClaudeAgentConfig | CodexAgentConfig;

/**
 * Contract that CLI-driven agents must implement.
 */
export interface CliAgent {
  /** Provider identifier used for logging and diagnostics. */
  readonly type: string;
  /** Resolved agent configuration. */
  readonly config: AnyAgentConfig;
  /** Executes the agent with the provided runtime options. */
  run(options: AgentRunOptions): Promise<AgentResult>;
  /** Returns the shell command string for display or logs. */
  getCommandString(): string;
}
