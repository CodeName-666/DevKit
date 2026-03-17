/**
 * @fileoverview Unit tests for configuration loading.
 *
 * Tests cover:
 * - Full config loading and cached results
 * - Individual YAML file parsing
 * - Error handling for missing files
 *
 * @see {@link ../src/config/loader.js} for implementation
 */
import { beforeEach, describe, expect, test } from "vitest";
import { clearConfigCache, loadConfig, loadYamlFile } from "../src/config/loader.js";
import type { PromptTemplateConfig } from "../src/config/types.js";

describe("config loader", () => {
  beforeEach(() => {
    clearConfigCache();
  });

  test("loadConfig laedt alle konfigurationsbereiche", () => {
    const config = loadConfig();

    expect(config.defaults.roles.planner).toMatchObject({
      type: "claude",
      allowedTools: "Write,Read,Edit,Bash,mcp__*"
    });
    expect(config.defaults.roles.implementer).toMatchObject({
      type: "codex"
    });
    expect(config.prompts.plan.template).toContain("{{task}}");
    expect(config.prompts.taskImpl.template).toContain("Task-ID: {{taskId}}");
    expect(config.prompts.refine.template).toContain("{{task}}");
    expect(config.messages.cli.usage.header).toContain("Usage: devkit");
    expect(config.paths.files.plan).toBe("plan.md");
    expect(config.paths.files.refinement).toBe("refinement.json");
  });

  test("loadConfig cached das Ergebnis", () => {
    const first = loadConfig();
    const second = loadConfig();

    expect(second).toBe(first);
  });

  test("loadYamlFile laedt einzelne YAML-Dateien", () => {
    const promptConfig = loadYamlFile<PromptTemplateConfig>("prompts/impl.yaml");
    expect(promptConfig.template).toContain("{{planPath}}");
  });

  test("loadYamlFile wirft Fehler bei fehlender Datei", () => {
    expect(() => loadYamlFile("does-not-exist.yaml")).toThrow("Config-Datei fehlt");
  });
});
