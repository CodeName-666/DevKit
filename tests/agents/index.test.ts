/**
 * @fileoverview Unit tests for agent construction helpers.
 *
 * Tests cover:
 * - Agent instantiation based on config discriminators
 * - Type guard behavior for agent configs
 *
 * @see {@link ../../src/agents/index.js} for implementation
 */
import { describe, expect, test } from "vitest";
import {
  ClaudeAgent,
  CodexAgent,
  createAgent,
  isClaudeConfig,
  isCodexConfig
} from "../../src/agents/index.js";

describe("agents factory", () => {
  test("createAgent erstellt ClaudeAgent", () => {
    const agent = createAgent({
      type: "claude",
      allowedTools: "Write",
      outputFormat: "json",
      sessionPersistence: false
    });

    expect(agent).toBeInstanceOf(ClaudeAgent);
  });

  test("createAgent erstellt CodexAgent", () => {
    const agent = createAgent({
      type: "codex",
      bypassApprovals: true
    });

    expect(agent).toBeInstanceOf(CodexAgent);
  });

  test("type guards erkennen agent-configs korrekt", () => {
    const claudeConfig = {
      type: "claude" as const,
      allowedTools: "Write",
      outputFormat: "json",
      sessionPersistence: false
    };
    const codexConfig = {
      type: "codex" as const,
      bypassApprovals: true
    };

    expect(isClaudeConfig(claudeConfig)).toBe(true);
    expect(isCodexConfig(claudeConfig)).toBe(false);
    expect(isClaudeConfig(codexConfig)).toBe(false);
    expect(isCodexConfig(codexConfig)).toBe(true);
  });
});
