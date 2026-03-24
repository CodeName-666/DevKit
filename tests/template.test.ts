/**
 * @fileoverview Unit tests for the template renderer.
 *
 * Tests cover:
 * - Simple and nested placeholder substitution
 * - Array section rendering
 * - Preserving unknown placeholders
 *
 * @see {@link ../src/config/loader.js} for implementation
 */
import { describe, expect, test, vi } from "vitest";
import { renderTemplate } from "../src/config/loader.js";

describe("template", () => {
  test("ersetzt einfache Platzhalter", () => {
    const result = renderTemplate("Hallo {{name}}", { name: "DevKit" });
    expect(result).toBe("Hallo DevKit");
  });

  test("ersetzt verschachtelte Platzhalter", () => {
    const result = renderTemplate("Pfad: {{run.planPath}}", {
      run: { planPath: "/tmp/plan.md" }
    });
    expect(result).toBe("Pfad: /tmp/plan.md");
  });

  test("rendert Array-Sektionen", () => {
    const result = renderTemplate("{{#items}}- {{.}}\n{{/items}}", {
      items: ["A", "B", "C"]
    });
    expect(result).toContain("- A");
    expect(result).toContain("- B");
    expect(result).toContain("- C");
  });

  test("laesst unbekannte Platzhalter unveraendert", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const result = renderTemplate("Wert: {{unknown}}", {});
      expect(result).toBe("Wert: {{unknown}}");
      expect(errorSpy).toHaveBeenCalledWith("Warnung: Template-Variable konnte nicht aufgeloest werden: unknown");
    } finally {
      errorSpy.mockRestore();
    }
  });
});
