/**
 * @fileoverview Unit tests for the Codex CLI agent.
 *
 * Tests cover:
 * - Command string composition for bypass flags
 * - Native vs Windows command execution paths
 *
 * @see {@link ../../src/agents/index.js} for implementation
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { CodexAgent } from "../../src/agents/index.js";
import { runSubprocess } from "../../src/subprocess.js";

vi.mock("../../src/subprocess.js", () => ({
  runSubprocess: vi.fn()
}));

const runSubprocessMock = vi.mocked(runSubprocess);

describe("CodexAgent", () => {
  beforeEach(() => {
    runSubprocessMock.mockReset();
    runSubprocessMock.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
  });

  test("getCommandString enthaelt bypass-flag wenn aktiviert", () => {
    const agent = new CodexAgent({
      type: "codex",
      bypassApprovals: true
    });

    expect(agent.getCommandString()).toBe(
      "codex exec - --dangerously-bypass-approvals-and-sandbox"
    );
  });

  test("getCommandString ohne bypass-flag wenn deaktiviert", () => {
    const agent = new CodexAgent({
      type: "codex",
      bypassApprovals: false
    });

    expect(agent.getCommandString()).toBe("codex exec -");
  });

  test("getCommandString enthaelt --model vor exec wenn gesetzt", () => {
    const agent = new CodexAgent({
      type: "codex",
      model: "o4-mini",
      bypassApprovals: true
    });

    const cmd = agent.getCommandString();
    expect(cmd).toContain("--model o4-mini");
    expect(cmd.indexOf("--model")).toBeLessThan(cmd.indexOf("exec"));
  });

  test("getCommandString enthaelt reasoning effort via -c", () => {
    const agent = new CodexAgent({
      type: "codex",
      model: "gpt-5.2-codex",
      reasoningEffort: "high",
      bypassApprovals: true
    });

    expect(agent.getCommandString()).toContain(
      '-c model_reasoning_effort="high"'
    );
  });

  test("run mit native runtime ruft codex direkt auf", async () => {
    const agent = new CodexAgent({
      type: "codex",
      bypassApprovals: true
    });

    await agent.run({
      cwd: "/tmp/project",
      input: "test-input",
      runtime: "native"
    });

    expect(runSubprocessMock).toHaveBeenCalledWith({
      command: "codex",
      args: ["exec", "-", "--dangerously-bypass-approvals-and-sandbox"],
      cwd: "/tmp/project",
      stdin: "test-input"
    });
  });

  test("run mit windows-cmd runtime ruft cmd.exe auf", async () => {
    const agent = new CodexAgent({
      type: "codex",
      bypassApprovals: false
    });

    await agent.run({
      cwd: "/tmp/project",
      input: "test-input",
      runtime: "windows-cmd"
    });

    expect(runSubprocessMock).toHaveBeenCalledWith({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", "codex exec -"],
      cwd: "/tmp/project",
      stdin: "test-input"
    });
  });

  test("run mit windows-cmd escaped Sonderzeichen im Command", async () => {
    const agent = new CodexAgent({
      type: "codex",
      model: "o4 (beta)",
      reasoningEffort: "high",
      bypassApprovals: false
    });

    await agent.run({
      cwd: "/tmp/project",
      input: "test-input",
      runtime: "windows-cmd"
    });

    expect(runSubprocessMock).toHaveBeenCalledWith({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", 'codex --model "o4 ^(beta^)" -c "model_reasoning_effort=""high""" exec -'],
      cwd: "/tmp/project",
      stdin: "test-input"
    });
  });
});
