import { spawn } from "node:child_process";

export type SubprocessResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type SubprocessOptions = {
  command: string;
  args: string[];
  cwd: string;
  stdin?: string;
  onStdoutChunk?: (chunk: string) => void;
  onStderrChunk?: (chunk: string) => void;
};

function ensureTrailingNewline(text: string): string {
  if (text === "" || text.endsWith("\n")) {
    return text;
  }

  return `${text}\n`;
}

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

    const settle = (result: SubprocessResult): void => {
      if (settled) {
        return;
      }

      settled = true;
      resolve(result);
    };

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
        exitCode: code ?? 1,
        stdout,
        stderr
      });
    });
  });
}
