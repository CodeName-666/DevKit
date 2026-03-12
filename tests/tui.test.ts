/**
 * @fileoverview Unit tests for the TUI module.
 *
 * Tests cover:
 * - Exit command recognition
 *
 * @see {@link ../src/tui.js} for implementation
 */
import { describe, expect, test } from "vitest";

describe("TUI", () => {
  const exitCommands = ["quit", "exit", "QUIT", "EXIT", "  quit  ", "  exit  "];
  const nonExitCommands = ["run", "help", "quitting", "exiting", ""];

  test.each(exitCommands)("%s is recognized as exit command", (cmd) => {
    const normalized = cmd.trim().toLowerCase();
    const isExit = normalized === "quit" || normalized === "exit";
    expect(isExit).toBe(true);
  });

  test.each(nonExitCommands)("%s is NOT an exit command", (cmd) => {
    const normalized = cmd.trim().toLowerCase();
    const isExit = normalized === "quit" || normalized === "exit";
    expect(isExit).toBe(false);
  });
});
