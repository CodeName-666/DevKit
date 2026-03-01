import type { CliRuntime } from "../pipeline.js";

export type AgentResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type AgentRunOptions = {
  cwd: string;
  input: string;
  runtime: CliRuntime;
  onStdoutChunk?: (chunk: string) => void;
  onStderrChunk?: (chunk: string) => void;
};

export type AgentConfig = {
  type: "claude" | "codex";
};

export type ClaudeAgentConfig = AgentConfig & {
  type: "claude";
  allowedTools: string;
  outputFormat: string;
  sessionPersistence: boolean;
};

export type CodexAgentConfig = AgentConfig & {
  type: "codex";
  bypassApprovals: boolean;
};

export type AnyAgentConfig = ClaudeAgentConfig | CodexAgentConfig;

export interface CliAgent {
  readonly type: string;
  readonly config: AnyAgentConfig;
  run(options: AgentRunOptions): Promise<AgentResult>;
  getCommandString(): string;
}
