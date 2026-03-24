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
import { buildImplPrompt, buildPlanPrompt, buildStructuredPlanPrompt, extractJsonPayload } from "../src/pipelinePhases.js";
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

  test("buildStructuredPlanPrompt enthaelt Aufgabe", () => {
    const prompt = buildStructuredPlanPrompt("Config Validation", "/tmp/refinement.json");

    expect(prompt).toContain("Config Validation");
  });

  test("buildStructuredPlanPrompt enthaelt refinementPath", () => {
    const prompt = buildStructuredPlanPrompt("Config Validation", "/tmp/refinement.json");

    expect(prompt).toContain("/tmp/refinement.json");
    expect(prompt).toContain("Write the result as a JSON file to");
  });

  test("buildStructuredPlanPrompt rendert Kontextdateien", () => {
    const prompt = buildStructuredPlanPrompt("Config Validation", "/tmp/refinement.json", [{ path: "src/config.ts", content: "export const x = 1;" }]);

    expect(prompt).toContain("src/config.ts");
    expect(prompt).toContain("export const x = 1;");
  });

  test("buildStructuredPlanPrompt rendert parallel-regeln", () => {
    const prompt = buildStructuredPlanPrompt("Config Validation", "/tmp/refinement.json", [], true);
    expect(prompt).toContain("Additional rules for parallel execution");
  });

  test("extractJsonPayload wirft bei Claude CLI error_max_turns ohne result", () => {
    const wrapper = JSON.stringify({ type: "result", subtype: "error_max_turns", is_error: false, num_turns: 25 });
    expect(() => extractJsonPayload(wrapper)).toThrow("Claude CLI lieferte kein Ergebnis");
  });

  test("extractJsonPayload extrahiert result aus Claude CLI wrapper", () => {
    const refinement = { goal: "test", tasks: [] };
    const wrapper = JSON.stringify({ type: "result", subtype: "success", result: JSON.stringify(refinement) });
    const payload = extractJsonPayload(wrapper);
    expect(JSON.parse(payload)).toEqual(refinement);
  });

  test("buildTaskImplPrompt enthaelt task-contracts", () => {
    const prompt = buildTaskImplPrompt(
      "/tmp/plan.md",
      "/tmp/refinement.json",
      {
        id: "task-2",
        file: "src/validators.ts",
        action: "create",
        description: "Validator bauen",
        depends_on: ["task-1"],
        interface_contract: {
          exports: ["validate(input: RawConfig): ValidConfig"],
          imports: ["src/types.ts#RawConfig", "src/types.ts#ValidConfig"]
        }
      },
      "Datei wurde bereits manuell editiert."
    );

    expect(prompt).toContain("Task-ID: task-2");
    expect(prompt).toContain("validate(input: RawConfig): ValidConfig");
    expect(prompt).toContain("src/types.ts#RawConfig");
    expect(prompt).toContain("Datei wurde bereits manuell editiert.");
  });
});
