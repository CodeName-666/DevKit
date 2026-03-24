/**
 * @fileoverview Child process wrapper with buffered output capture.
 *
 * This module normalizes subprocess execution so CLI callers can rely on a
 * consistent result object and optional streaming hooks for live output.
 *
 * @module subprocess
 * @packageDocumentation
 */
import { spawn } from "node:child_process";

const SIGTERM_TIMEOUT_MS = 250;
const SIGKILL_TIMEOUT_MS = 2_000;

/**
 * Result of a subprocess invocation with captured output.
 */
export type SubprocessResult = {
  /** Exit code reported by the child process. */
  exitCode: number;
  /** Full stdout collected during execution. */
  stdout: string;
  /** Full stderr collected during execution. */
  stderr: string;
};

/**
 * Options for running a subprocess.
 */
export type SubprocessOptions = {
  /** Executable or command to spawn. */
  command: string;
  /** Arguments passed to the command. */
  args: string[];
  /** Working directory for the child process. */
  cwd: string;
  /** Optional stdin to send before closing the input stream. */
  stdin?: string;
  /** Optional hook for incremental stdout processing. */
  onStdoutChunk?: (chunk: string) => void;
  /** Optional hook for incremental stderr processing. */
  onStderrChunk?: (chunk: string) => void;
};

/**
 * Ensures error text ends with a newline for clean terminal output.
 */
function ensureTrailingNewline(text: string): string {
  if (text === "" || text.endsWith("\n")) {
    return text;
  }

  return `${text}\n`;
}

/**
 * Runs a subprocess and resolves with buffered stdout/stderr.
 *
 * @param options - Execution details and streaming hooks.
 * @returns A promise that resolves with the subprocess result.
 * @remarks
 * The promise never rejects; errors are surfaced via the result object.
 */
export function runSubprocess(
  options: SubprocessOptions
): Promise<SubprocessResult> {
  return new Promise((resolve) => {
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      shell: false
    });

    let settled = false;
    let stdout = "";
    let stderr = "";
    let cancelRequested = false;
    let sigtermTimer: NodeJS.Timeout | undefined;
    let sigkillTimer: NodeJS.Timeout | undefined;

    const settle = (result: SubprocessResult): void => {
      if (settled) {
        return;
      }
      if (sigtermTimer) clearTimeout(sigtermTimer);
      if (sigkillTimer) clearTimeout(sigkillTimer);
      process.removeListener("SIGINT", onSigint);
      settled = true;
      resolve(result);
    };
    const onSigint = (): void => {
      if (cancelRequested || settled) {
        return;
      }
      cancelRequested = true;
      child.kill("SIGINT");
      sigtermTimer = setTimeout(() => {
        if (!settled) {
          child.kill("SIGTERM");
          sigkillTimer = setTimeout(() => {
            if (!settled) child.kill("SIGKILL");
          }, SIGKILL_TIMEOUT_MS);
        }
      }, SIGTERM_TIMEOUT_MS);
    };
    process.on("SIGINT", onSigint);

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");

    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      options.onStdoutChunk?.(chunk);
    });

    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
      options.onStderrChunk?.(chunk);
    });

    child.stdin?.on("error", (error: Error) => {
      settle({
        exitCode: 1,
        stdout,
        stderr: ensureTrailingNewline(`${stderr}${error.message}`)
      });
    });

    if (options.stdin !== undefined) {
      child.stdin?.setDefaultEncoding("utf8");
      child.stdin?.end(options.stdin);
    } else {
      child.stdin?.end();
    }

    child.on("error", (error) => {
      settle({
        exitCode: 1,
        stdout,
        stderr: ensureTrailingNewline(`${stderr}${error.message}`)
      });
    });

    child.on("close", (code) => {
      settle({
        exitCode: cancelRequested ? 130 : code ?? 1,
        stdout,
        stderr: cancelRequested ? ensureTrailingNewline(`${stderr}aborted by SIGINT`) : stderr
      });
    });
  });
}
