import { describe, expect, test } from "vitest";
import { DEFAULTS, mergeConfig } from "../src/defaults.js";

describe("defaults", () => {
  test("DEFAULTS hat erwartete Werte", () => {
    expect(DEFAULTS.claude.maxTurns).toBe(10);
    expect(DEFAULTS.claude.allowedTools).toBe("Write,Read,Edit,Bash");
    expect(DEFAULTS.codex.bypassApprovals).toBe(true);
  });

  test("mergeConfig ueberschreibt nur angegebene Werte", () => {
    const config = mergeConfig({
      claude: { maxTurns: 5 }
    });

    expect(config.claude.maxTurns).toBe(5);
    expect(config.claude.allowedTools).toBe("Write,Read,Edit,Bash");
    expect(config.codex.bypassApprovals).toBe(true);
  });
});
