/**
 * @fileoverview Unit tests for default configuration merging.
 *
 * Tests cover:
 * - Baseline defaults loaded from config
 * - Merge behavior for partial overrides
 *
 * @see {@link ../src/defaults.js} for implementation
 */
import { describe, expect, test } from "vitest";
import { DEFAULTS, DEFAULT_CLAUDE_CONFIG, mergeConfig } from "../src/defaults.js";

describe("defaults", () => {
  test("DEFAULTS hat erwartete Werte", () => {
    expect(DEFAULT_CLAUDE_CONFIG).toMatchObject({
      type: "claude",
      model: "opus",
      maxTurns: 25,
      allowedTools: "Write,Read,Edit,Bash,mcp__*"
    });
    expect(DEFAULTS.roles.planner).toMatchObject({
      type: "claude",
      model: "opus",
      maxTurns: 25,
      allowedTools: "Write,Read,Edit,Bash,mcp__*"
    });
    expect(DEFAULTS.roles.reviewer).toMatchObject({
      type: "claude",
      model: "sonnet",
      maxTurns: 25,
      allowedTools: "Read,Bash,mcp__*"
    });
    expect(DEFAULTS.roles.implementer).toMatchObject({
      type: "codex",
      model: "gpt-5.2-codex",
      reasoningEffort: "high",
      bypassApprovals: true
    });
  });

  test("mergeConfig ueberschreibt nur angegebene Werte", () => {
    const config = mergeConfig({
      roles: {
        planner: { allowedTools: "Read,Write" }
      }
    });

    expect(config.roles.planner).toMatchObject({
      type: "claude",
      allowedTools: "Read,Write"
    });
    expect(config.roles.implementer).toMatchObject({
      type: "codex",
      bypassApprovals: true
    });
  });
});
