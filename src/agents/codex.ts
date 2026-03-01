import type { AgentResult, AgentRunOptions, CliAgent, CodexAgentConfig } from "./types.js";
import { runSubprocess } from "../subprocess.js";

export class CodexAgent implements CliAgent {
  readonly type = "codex";

  constructor(readonly config: CodexAgentConfig) {}

  async run(options: AgentRunOptions): Promise<AgentResult> {
    if (options.runtime === "windows-cmd") {
      return this.runWindowsCmd(options);
    }
    return this.runNative(options);
  }

  getCommandString(): string {
    return `codex ${this.buildArgs().join(" ")}`;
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
      command: "codex",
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
    const args = ["exec", "-"];

    if (this.config.bypassApprovals) {
      args.push("--dangerously-bypass-approvals-and-sandbox");
    }

    return args;
  }
}
