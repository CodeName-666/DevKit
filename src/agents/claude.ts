/**
 * @fileoverview Claude CLI agent implementation.
 *
 * Wraps the Claude Code CLI to run planning prompts, including a Windows
 * command variant for environments that require `cmd.exe`.
 *
 * @module agents/claude
 * @packageDocumentation
 */
import type { AgentResult, AgentRunOptions, ClaudeAgentConfig, CliAgent } from "./types.js";
import { runSubprocess } from "../subprocess.js";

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
      args: ["/d", "/s", "/c", this.getCommandString()],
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
