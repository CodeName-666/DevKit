/**
 * @fileoverview Unit tests for the Claude CLI agent.
 *
 * Tests cover:
 * - Command string composition for flags
 * - Native vs Windows command execution paths
 *
 * @see {@link ../../src/agents/index.js} for implementation
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ClaudeAgent } from "../../src/agents/index.js";
import { runSubprocess } from "../../src/subprocess.js";

vi.mock("../../src/subprocess.js", () => ({
  runSubprocess: vi.fn()
}));

const runSubprocessMock = vi.mocked(runSubprocess);

describe("ClaudeAgent", () => {
  beforeEach(() => {
    runSubprocessMock.mockReset();
    runSubprocessMock.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
  });

  test("getCommandString enthaelt erwartete Flags", () => {
    const agent = new ClaudeAgent({
      type: "claude",
      maxTurns: 25,
      allowedTools: "Write,Read",
      outputFormat: "json",
      sessionPersistence: false
    });

    expect(agent.getCommandString()).toBe(
      "claude -p --max-turns 25 --allowedTools Write,Read --output-format json --no-session-persistence"
    );
  });

  test("getCommandString ohne no-session bei sessionPersistence=true", () => {
    const agent = new ClaudeAgent({
      type: "claude",
      allowedTools: "Write",
      outputFormat: "json",
      sessionPersistence: true
    });

    expect(agent.getCommandString()).toBe(
      "claude -p --allowedTools Write --output-format json"
    );
  });

  test("getCommandString enthaelt --model wenn gesetzt", () => {
    const agent = new ClaudeAgent({
      type: "claude",
      model: "claude-opus-4-6",
      allowedTools: "Write,Read",
      outputFormat: "json",
      sessionPersistence: false
    });

    expect(agent.getCommandString()).toContain("--model claude-opus-4-6");
  });

  test("getCommandString ohne --model wenn nicht gesetzt", () => {
    const agent = new ClaudeAgent({
      type: "claude",
      allowedTools: "Write,Read",
      outputFormat: "json",
      sessionPersistence: false
    });

    expect(agent.getCommandString()).not.toContain("--model");
  });

  test("run mit native runtime ruft claude direkt auf", async () => {
    const agent = new ClaudeAgent({
      type: "claude",
      maxTurns: 25,
      allowedTools: "Write",
      outputFormat: "json",
      sessionPersistence: false
    });

    await agent.run({
      cwd: "/tmp/project",
      input: "test-input",
      runtime: "native"
    });

    expect(runSubprocessMock).toHaveBeenCalledWith({
      command: "claude",
      args: [
        "-p",
        "--max-turns",
        "25",
        "--allowedTools",
        "Write",
        "--output-format",
        "json",
        "--no-session-persistence"
      ],
      cwd: "/tmp/project",
      stdin: "test-input"
    });
  });

  test("run mit windows-cmd runtime ruft cmd.exe auf", async () => {
    const agent = new ClaudeAgent({
      type: "claude",
      maxTurns: 25,
      allowedTools: "Write",
      outputFormat: "json",
      sessionPersistence: false
    });

    await agent.run({
      cwd: "/tmp/project",
      input: "test-input",
      runtime: "windows-cmd"
    });

    expect(runSubprocessMock).toHaveBeenCalledWith({
      command: "cmd.exe",
      args: [
        "/d",
        "/s",
        "/c",
        "claude -p --max-turns 25 --allowedTools Write --output-format json --no-session-persistence"
      ],
      cwd: "/tmp/project",
      stdin: "test-input"
    });
  });

  test("run mit windows-cmd escaped Sonderzeichen im Command", async () => {
    const agent = new ClaudeAgent({
      type: "claude",
      model: 'claude "beta"',
      allowedTools: "Write&(Read)",
      outputFormat: "json value",
      sessionPersistence: false
    });

    await agent.run({
      cwd: "/tmp/project",
      input: "test-input",
      runtime: "windows-cmd"
    });

    expect(runSubprocessMock).toHaveBeenCalledWith({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", 'claude -p --model "claude ""beta""" --allowedTools "Write^&^(Read^)" --output-format "json value" --no-session-persistence'],
      cwd: "/tmp/project",
      stdin: "test-input"
    });
  });
});
