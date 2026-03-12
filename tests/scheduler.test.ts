import { describe, expect, test } from "vitest";
import { buildDag, computeWaves, parseStructuredRefinement } from "../src/scheduler.js";

function refinementJson(tasks: unknown[]): string {
  return JSON.stringify({
    goal: "Parallel",
    vision_alignment: "Passt.",
    architecture_impact: {
      files_current: 15,
      files_after: 15,
      new_files: [],
      modified_files: ["src/pipeline.ts"],
      loc_estimate: "+20 LOC",
      call_depth_ok: true,
      import_budget_ok: true,
      budget_notes: "Im Budget."
    },
    current_state: "Alt",
    target_state: "Neu",
    resolved_questions: [],
    risks: [],
    acceptance: [],
    tasks,
    follow_up: [],
    open_questions: []
  });
}

describe("scheduler", () => {
  test("parseStructuredRefinement vergibt fallback-ids", () => {
    const parsed = parseStructuredRefinement(refinementJson([
      { file: "src/a.ts", action: "create", description: "A" },
      { file: "src/b.ts", action: "modify", description: "B" }
    ]));

    expect(parsed.tasks.map((task) => task.id)).toEqual(["task-1", "task-2"]);
    expect(parsed.tasks.map((task) => task.depends_on)).toEqual([[], []]);
  });

  test("parseStructuredRefinement erkennt doppelte ids", () => {
    expect(() => parseStructuredRefinement(refinementJson([
      { id: "task-1", file: "src/a.ts", action: "create", description: "A", depends_on: [] },
      { id: "task-1", file: "src/b.ts", action: "modify", description: "B", depends_on: [] }
    ]))).toThrow("doppelte Task-ID");
  });

  test("parseStructuredRefinement erkennt unbekannte depends_on ids", () => {
    expect(() => parseStructuredRefinement(refinementJson([
      { id: "task-1", file: "src/a.ts", action: "create", description: "A", depends_on: ["task-9"] }
    ]))).toThrow("unbekannte depends_on-Referenz");
  });

  test("parseStructuredRefinement erkennt zyklen", () => {
    expect(() => parseStructuredRefinement(refinementJson([
      { id: "task-1", file: "src/a.ts", action: "create", description: "A", depends_on: ["task-2"] },
      { id: "task-2", file: "src/b.ts", action: "modify", description: "B", depends_on: ["task-1"] }
    ]))).toThrow("zyklische Abhaengigkeit");
  });

  test("computeWaves bildet diamant-graphen korrekt ab", () => {
    const tasks = parseStructuredRefinement(refinementJson([
      { id: "task-1", file: "src/types.ts", action: "create", description: "Types", depends_on: [] },
      { id: "task-2", file: "src/validators.ts", action: "create", description: "Validators", depends_on: ["task-1"] },
      { id: "task-3", file: "src/parser.ts", action: "create", description: "Parser", depends_on: ["task-1"] },
      { id: "task-4", file: "src/pipeline.ts", action: "modify", description: "Pipeline", depends_on: ["task-2", "task-3"] }
    ])).tasks;

    const waves = computeWaves(buildDag(tasks));
    expect(waves).toHaveLength(3);
    expect(waves[0]?.map((task) => task.id)).toEqual(["task-1"]);
    expect(waves[1]?.map((task) => task.id)).toEqual(["task-2", "task-3"]);
    expect(waves[2]?.map((task) => task.id)).toEqual(["task-4"]);
  });
});
