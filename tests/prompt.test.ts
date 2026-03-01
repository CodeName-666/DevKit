/**
 * @fileoverview Unit tests for prompt builders.
 *
 * Tests cover:
 * - Prompt content for tasks and plan paths
 * - Non-empty prompt output
 * - Custom section injection for plan prompts
 *
 * @see {@link ../src/prompt.js} for implementation
 */
import { describe, expect, test } from "vitest";
import { buildImplPrompt, buildPlanPrompt } from "../src/prompt.js";

describe("prompt", () => {
  test("buildPlanPrompt enthaelt die User-Aufgabe", () => {
    const prompt = buildPlanPrompt({
      task: "Implementiere Login mit JWT",
      planPath: "/tmp/plan.md"
    });

    expect(prompt).toContain("Implementiere Login mit JWT");
  });

  test("buildPlanPrompt enthaelt den planPath", () => {
    const prompt = buildPlanPrompt({
      task: "Implementiere Login mit JWT",
      planPath: "/tmp/plan.md"
    });

    expect(prompt).toContain("/tmp/plan.md");
  });

  test("buildImplPrompt enthaelt den planPath", () => {
    const prompt = buildImplPrompt({ planPath: "/tmp/plan.md" });
    expect(prompt).toContain("/tmp/plan.md");
  });

  test("Prompts sind nicht leer", () => {
    const planPrompt = buildPlanPrompt({
      task: "Implementiere Login mit JWT",
      planPath: "/tmp/plan.md"
    });
    const implPrompt = buildImplPrompt({ planPath: "/tmp/plan.md" });

    expect(planPrompt.trim()).not.toBe("");
    expect(implPrompt.trim()).not.toBe("");
  });

  test("buildPlanPrompt nutzt optionale custom-sections", () => {
    const prompt = buildPlanPrompt({
      task: "Implementiere Login mit JWT",
      planPath: "/tmp/plan.md",
      sections: ["Scope", "Dateien", "Tests"]
    });

    expect(prompt).toContain("- Scope");
    expect(prompt).toContain("- Dateien");
    expect(prompt).toContain("- Tests");
  });
});
