/**
 * @fileoverview Codex CLI agent implementation.
 *
 * Wraps the Codex CLI to execute implementation prompts with optional
 * approval bypass settings and Windows command handling.
 *
 * @module agents/codex
 * @packageDocumentation
 */
import type { AgentResult, AgentRunOptions, CliAgent, CodexAgentConfig } from "./types.js";
import { runSubprocess } from "../subprocess.js";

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
