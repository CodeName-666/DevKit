import type { AgentResult, AgentRunOptions, ClaudeAgentConfig, CliAgent } from "./types.js";
import { runSubprocess } from "../subprocess.js";

export class ClaudeAgent implements CliAgent {
  readonly type = "claude";

  constructor(readonly config: ClaudeAgentConfig) {}

  async run(options: AgentRunOptions): Promise<AgentResult> {
    if (options.runtime === "windows-cmd") {
      return this.runWindowsCmd(options);
    }
    return this.runNative(options);
  }

  getCommandString(): string {
    return `claude ${this.buildArgs().join(" ")}`;
  }

  private getChunkCallbacks(options: AgentRunOptions): {
    onStdoutChunk?: (chunk: string) => void;
    onStderrChunk?: (chunk: string) => void;
  } {
    return {
      ...(options.onStdoutChunk ? { onStdoutChunk: options.onStdoutChunk } : {}),
      ...(options.onStderrChunk ? { onStderrChunk: options.onStderrChunk } : {})
    };
  }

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

  private buildArgs(): string[] {
    const args = [
      "-p",
      "--allowedTools",
      this.config.allowedTools,
      "--output-format",
      this.config.outputFormat
    ];

    if (!this.config.sessionPersistence) {
      args.push("--no-session-persistence");
    }

    return args;
  }
}
