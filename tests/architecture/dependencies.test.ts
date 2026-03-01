/**
 * @fileoverview Architecture dependency tests.
 *
 * Tests cover:
 * - Import budget per source file
 * - Absence of circular dependencies
 *
 * @see {@link ./helpers.js} for helper utilities
 */
import { describe, expect, test } from "vitest";
import {
  getProjectImports,
  getSourceFiles,
  resolveImport
} from "./helpers.js";

function findCycle(graph: Map<string, string[]>): string[] | null {
  const visited = new Set<string>();
  const active = new Set<string>();
  const stack: string[] = [];

  function visit(node: string): string[] | null {
    if (active.has(node)) {
      const cycleStart = stack.indexOf(node);
      return stack.slice(cycleStart).concat(node);
    }

    if (visited.has(node)) {
      return null;
    }

    visited.add(node);
    active.add(node);
    stack.push(node);

    const neighbors = graph.get(node) ?? [];
    for (const neighbor of neighbors) {
      const cycle = visit(neighbor);
      if (cycle) {
        return cycle;
      }
    }

    stack.pop();
    active.delete(node);
    return null;
  }

  for (const node of graph.keys()) {
    const cycle = visit(node);
    if (cycle) {
      return cycle;
    }
  }

  return null;
}

describe("Dependency-Tests", () => {
  test("import-budget: max 5 projekt-imports pro datei", () => {
    const files = getSourceFiles();

    for (const file of files) {
      const projectImports = getProjectImports(file.content);
      expect(projectImports.length).toBeLessThanOrEqual(5);
    }
  });

  test("keine zirkulären abhängigkeiten", () => {
    const files = getSourceFiles();
    const knownFiles = new Set(files.map((file) => file.absolutePath));
    const graph = new Map<string, string[]>();

    for (const file of files) {
      const imports = getProjectImports(file.content);
      const resolvedImports = imports
        .map((specifier) =>
          resolveImport(file.absolutePath, specifier, knownFiles)
        )
        .filter((candidate): candidate is string => candidate !== null);

      graph.set(file.absolutePath, resolvedImports);
    }

    const cycle = findCycle(graph);
    expect(cycle).toBeNull();
  });
});
