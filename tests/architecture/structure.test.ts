/**
 * @fileoverview Architecture structure tests.
 *
 * Tests cover:
 * - Forbidden iteration and batching patterns
 * - Forbidden class name patterns
 * - File count and line count budgets
 *
 * @see {@link ./helpers.js} for helper utilities
 */
import { describe, expect, test } from "vitest";
import { getSourceFiles } from "./helpers.js";

const FORBIDDEN_CLASS_NAMES = /\bclass\s+\w+(Factory|Manager|Builder|Registry|Handler|Coordinator|Executor)\b/;

describe("Struktur-Tests", () => {
  test("keine synchrone iterations-schleife in der pipeline", () => {
    const pipeline = getSourceFiles().find(
      (file) => file.relativePath === "pipeline.ts"
    );

    expect(pipeline).toBeDefined();
    expect(/\bfor\s*\(/.test(pipeline?.content ?? "")).toBe(false);
  });

  test("kein Promise.all auf agent-ergebnisse (= sammelphase)", () => {
    const files = getSourceFiles();
    const hasPromiseAll = files.some((file) => file.content.includes("Promise.all("));
    expect(hasPromiseAll).toBe(false);
  });

  test("keine verbotenen klassennamen (*Factory, *Manager, ...)", () => {
    const files = getSourceFiles();
    const hasForbiddenClassName = files.some((file) =>
      FORBIDDEN_CLASS_NAMES.test(file.content)
    );
    expect(hasForbiddenClassName).toBe(false);
  });

  test("budget: max 15 source-dateien", () => {
    const files = getSourceFiles().filter((file) => file.relativePath !== "index.ts");
    expect(files.length).toBeLessThanOrEqual(15);
  });

  test("budget: keine datei über 300 LOC", () => {
    const files = getSourceFiles();
    const oversized = files.filter((file) => file.lineCount > 300);
    expect(oversized).toHaveLength(0);
  });
});
