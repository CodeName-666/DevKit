/**
 * @fileoverview Unit tests for prompt builders.
 *
 * Tests cover:
 * - Prompt content for tasks and plan paths
 * - Non-empty prompt output
 * - Custom section injection for plan prompts
 *
 * @see {@link ../src/pipelinePhases.js} for implementation
 */
import { describe, expect, test } from "vitest";
import { buildImplPrompt, buildPlanPrompt, buildStructuredPlanPrompt } from "../src/pipelinePhases.js";
import { buildTaskImplPrompt } from "../src/pipelinePhases.js";

describe("prompt", () => {
  test("buildPlanPrompt enthaelt die User-Aufgabe", () => {
    const prompt = buildPlanPrompt("Implementiere Login mit JWT", "/tmp/plan.md");

    expect(prompt).toContain("Implementiere Login mit JWT");
  });

  test("buildPlanPrompt enthaelt den planPath", () => {
    const prompt = buildPlanPrompt("Implementiere Login mit JWT", "/tmp/plan.md");

    expect(prompt).toContain("/tmp/plan.md");
  });

  test("buildImplPrompt enthaelt den planPath", () => {
    const prompt = buildImplPrompt("/tmp/plan.md");
    expect(prompt).toContain("/tmp/plan.md");
  });

  test("buildImplPrompt enthaelt optional den refinementPath", () => {
    const prompt = buildImplPrompt("/tmp/plan.md", [], "/tmp/refinement.json");
    expect(prompt).toContain("/tmp/refinement.json");
    expect(prompt).toContain("Wenn plan.md und refinement.json voneinander abweichen");
  });

  test("Prompts sind nicht leer", () => {
    const planPrompt = buildPlanPrompt("Implementiere Login mit JWT", "/tmp/plan.md");
    const implPrompt = buildImplPrompt("/tmp/plan.md");

    expect(planPrompt.trim()).not.toBe("");
    expect(implPrompt.trim()).not.toBe("");
  });

  test("buildPlanPrompt nutzt optionale custom-sections", () => {
    const prompt = buildPlanPrompt("Implementiere Login mit JWT", "/tmp/plan.md", ["Scope", "Dateien", "Tests"]);

    expect(prompt).toContain("- Scope");
    expect(prompt).toContain("- Dateien");
    expect(prompt).toContain("- Tests");
  });

  test("buildStructuredPlanPrompt enthaelt Aufgabe und Datei-Budget", () => {
    const prompt = buildStructuredPlanPrompt("Config Validation", 15);

    expect(prompt).toContain("Config Validation");
    expect(prompt).toContain("15/15");
  });

  test("buildStructuredPlanPrompt rendert Kontextdateien", () => {
    const prompt = buildStructuredPlanPrompt("Config Validation", 15, [{ path: "src/config.ts", content: "export const x = 1;" }]);

    expect(prompt).toContain("src/config.ts");
    expect(prompt).toContain("export const x = 1;");
  });

  test("buildStructuredPlanPrompt rendert parallel-regeln", () => {
    const prompt = buildStructuredPlanPrompt("Config Validation", 15, [], true);
    expect(prompt).toContain("Additional rules for parallel execution");
  });

  test("buildTaskImplPrompt enthaelt task-contracts", () => {
    const prompt = buildTaskImplPrompt("/tmp/plan.md", "/tmp/refinement.json", {
      id: "task-2",
      file: "src/validators.ts",
      action: "create",
      description: "Validator bauen",
      depends_on: ["task-1"],
      interface_contract: {
        exports: ["validate(input: RawConfig): ValidConfig"],
        imports: ["src/types.ts#RawConfig", "src/types.ts#ValidConfig"]
      }
    });

    expect(prompt).toContain("Task-ID: task-2");
    expect(prompt).toContain("validate(input: RawConfig): ValidConfig");
    expect(prompt).toContain("src/types.ts#RawConfig");
  });
});
