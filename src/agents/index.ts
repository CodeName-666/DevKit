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
import { runSubprocess } from "../subprocess.js";

export type {
  AgentConfig,
  AgentResult,
  AgentRunOptions,
  AnyAgentConfig,
  ClaudeAgentConfig,
  CliAgent,
  CodexAgentConfig
};

function escapeCmdArg(value: string): string {
  const escaped = value.replace(/\^/g, "^^").replace(/"/g, "\"\"").replace(/%/g, "%%").replace(/[&|<>()!]/g, "^$&");
  return /[\s"&|<>()!%^]/.test(value) ? `"${escaped}"` : escaped;
}

function buildWindowsCommand(command: string, args: string[]): string {
  return [command, ...args].map(escapeCmdArg).join(" ");
}

/**
 * CLI-backed agent for invoking Claude Code.
 */
export class ClaudeAgent implements CliAgent {
  readonly type = "claude";

  /**
   * Creates a Claude agent with the provided configuration.
   *
   * @param config - Claude-specific configuration settings.
   */
  constructor(readonly config: ClaudeAgentConfig) {}

  /**
   * Runs the Claude CLI using the appropriate shell for the runtime.
   *
   * @param options - Runtime options and input prompt.
   * @returns The subprocess result with captured output.
   */
  async run(options: AgentRunOptions): Promise<AgentResult> {
    if (options.runtime === "windows-cmd") {
      return this.runWindowsCmd(options);
    }
    return this.runNative(options);
  }

  /**
   * Returns the command string used for display and diagnostics.
   */
  getCommandString(): string {
    return `claude ${this.buildArgs().join(" ")}`;
  }

  /**
   * Normalizes optional stdout/stderr streaming callbacks.
   */
  private getChunkCallbacks(options: AgentRunOptions): {
    onStdoutChunk?: (chunk: string) => void;
    onStderrChunk?: (chunk: string) => void;
  } {
    return {
      ...(options.onStdoutChunk ? { onStdoutChunk: options.onStdoutChunk } : {}),
      ...(options.onStderrChunk ? { onStderrChunk: options.onStderrChunk } : {})
    };
  }

  /**
   * Runs the Claude CLI directly with native arguments.
   */
  private async runNative(options: AgentRunOptions): Promise<AgentResult> {
    const chunkCallbacks = this.getChunkCallbacks(options);
    return runSubprocess({
      command: "claude",
      args: this.buildArgs(),
      cwd: options.cwd,
      stdin: options.input,
      ...chunkCallbacks
    });
  }

  /**
   * Runs the Claude CLI via cmd.exe for Windows command resolution.
   */
  private async runWindowsCmd(options: AgentRunOptions): Promise<AgentResult> {
    const chunkCallbacks = this.getChunkCallbacks(options);
    return runSubprocess({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", buildWindowsCommand("claude", this.buildArgs())],
      cwd: options.cwd,
      stdin: options.input,
      ...chunkCallbacks
    });
  }

  /**
   * Builds CLI arguments from the current configuration.
   */
  private buildArgs(): string[] {
    const args = ["-p"];

    if (this.config.model) {
      args.push("--model", this.config.model);
    }

    if (this.config.maxTurns !== undefined) {
      args.push("--max-turns", String(this.config.maxTurns));
    }

    args.push(
      "--allowedTools",
      this.config.allowedTools,
      "--output-format",
      this.config.outputFormat
    );

    if (!this.config.sessionPersistence) {
      args.push("--no-session-persistence");
    }

    return args;
  }
}

/**
 * CLI-backed agent for invoking Codex.
 */
export class CodexAgent implements CliAgent {
  readonly type = "codex";

  /**
   * Creates a Codex agent with the provided configuration.
   *
   * @param config - Codex-specific configuration settings.
   */
  constructor(readonly config: CodexAgentConfig) {}

  /**
   * Runs the Codex CLI using the appropriate shell for the runtime.
   *
   * @param options - Runtime options and input prompt.
   * @returns The subprocess result with captured output.
   */
  async run(options: AgentRunOptions): Promise<AgentResult> {
    if (options.runtime === "windows-cmd") {
      return this.runWindowsCmd(options);
    }
    return this.runNative(options);
  }

  /**
   * Returns the command string used for display and diagnostics.
   */
  getCommandString(): string {
    return `codex ${this.buildArgs().join(" ")}`;
  }

  /**
   * Normalizes optional stdout/stderr streaming callbacks.
   */
  private getChunkCallbacks(options: AgentRunOptions): {
    onStdoutChunk?: (chunk: string) => void;
    onStderrChunk?: (chunk: string) => void;
  } {
    return {
      ...(options.onStdoutChunk ? { onStdoutChunk: options.onStdoutChunk } : {}),
      ...(options.onStderrChunk ? { onStderrChunk: options.onStderrChunk } : {})
    };
  }

  /**
   * Runs the Codex CLI directly with native arguments.
   */
  private async runNative(options: AgentRunOptions): Promise<AgentResult> {
    const chunkCallbacks = this.getChunkCallbacks(options);
    return runSubprocess({
      command: "codex",
      args: this.buildArgs(),
      cwd: options.cwd,
      stdin: options.input,
      ...chunkCallbacks
    });
  }

  /**
   * Runs the Codex CLI via cmd.exe for Windows command resolution.
   */
  private async runWindowsCmd(options: AgentRunOptions): Promise<AgentResult> {
    const chunkCallbacks = this.getChunkCallbacks(options);
    return runSubprocess({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", buildWindowsCommand("codex", this.buildArgs())],
      cwd: options.cwd,
      stdin: options.input,
      ...chunkCallbacks
    });
  }

  /**
   * Builds CLI arguments from the current configuration.
   */
  private buildArgs(): string[] {
    const args: string[] = [];

    if (this.config.model) {
      args.push("--model", this.config.model);
    }

    if (this.config.reasoningEffort) {
      const value = JSON.stringify(this.config.reasoningEffort);
      args.push("-c", `model_reasoning_effort=${value}`);
    }

    args.push("exec", "-");

    if (this.config.bypassApprovals) {
      args.push("--dangerously-bypass-approvals-and-sandbox");
    }

    return args;
  }
}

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
