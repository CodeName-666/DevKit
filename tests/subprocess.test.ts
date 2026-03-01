/**
 * @fileoverview Unit tests for subprocess execution.
 *
 * Tests cover:
 * - Exit code and stdout/stderr capture
 * - Working directory handling
 * - stdin passthrough and streaming callbacks
 *
 * @see {@link ../src/subprocess.js} for implementation
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { runSubprocess } from "../src/subprocess.js";

const NODE_BINARY = process.execPath;

describe("runSubprocess", () => {
  test("fuehrt einfachen Befehl aus und gibt stdout zurueck", async () => {
    const result = await runSubprocess({
      command: NODE_BINARY,
      args: ["-e", "process.stdout.write('ok')"],
      cwd: process.cwd()
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("ok");
    expect(result.stderr).toBe("");
  });

  test("gibt Exit-Code korrekt zurueck (Erfolg)", async () => {
    const result = await runSubprocess({
      command: NODE_BINARY,
      args: ["-e", "process.exit(0)"],
      cwd: process.cwd()
    });

    expect(result.exitCode).toBe(0);
  });

  test("gibt Exit-Code korrekt zurueck (Fehler)", async () => {
    const result = await runSubprocess({
      command: NODE_BINARY,
      args: ["-e", "process.exit(7)"],
      cwd: process.cwd()
    });

    expect(result.exitCode).toBe(7);
  });

  test("setzt cwd korrekt fuer den Subprocess", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devkit-subprocess-"));

    try {
      const result = await runSubprocess({
        command: NODE_BINARY,
        args: ["-e", "process.stdout.write(process.cwd())"],
        cwd
      });

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe(cwd);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("sammelt stderr bei Fehler", async () => {
    const result = await runSubprocess({
      command: NODE_BINARY,
      args: ["-e", "process.stderr.write('kaputt');process.exit(3);"],
      cwd: process.cwd()
    });

    expect(result.exitCode).toBe(3);
    expect(result.stderr).toContain("kaputt");
  });

  test("uebergibt stdin an den Subprocess", async () => {
    const result = await runSubprocess({
      command: NODE_BINARY,
      args: ["-e", "process.stdin.on('data', c => process.stdout.write(c))"],
      cwd: process.cwd(),
      stdin: "stdin-test"
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("stdin-test");
  });

  test("liefert stdout/stderr-chunks ueber callbacks", async () => {
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    const result = await runSubprocess({
      command: NODE_BINARY,
      args: ["-e", "process.stdout.write('out'); process.stderr.write('err');"],
      cwd: process.cwd(),
      onStdoutChunk: (chunk) => {
        stdoutChunks.push(chunk);
      },
      onStderrChunk: (chunk) => {
        stderrChunks.push(chunk);
      }
    });

    expect(result.exitCode).toBe(0);
    expect(stdoutChunks.join("")).toContain("out");
    expect(stderrChunks.join("")).toContain("err");
  });
});
