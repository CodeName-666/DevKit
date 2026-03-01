/**
 * @fileoverview YAML configuration loader with simple caching.
 *
 * The loader resolves config files relative to the bundled config directory,
 * parses them once, and reuses the result for fast subsequent access.
 *
 * @module config/loader
 * @packageDocumentation
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type {
  AppConfig,
  DefaultsConfig,
  MessagesConfig,
  PathsConfig,
  PromptTemplateConfig
} from "./types.js";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = resolve(moduleDir, "../../config");

let cachedConfig: AppConfig | null = null;

/**
 * Loads and parses a YAML file from the config directory.
 *
 * @typeParam T - Expected shape of the parsed config.
 * @param relativePath - Path relative to the config root.
 * @returns Parsed YAML content.
 * @throws When the file is missing or contains invalid YAML.
 */
export function loadYamlFile<T>(relativePath: string): T {
  const absolutePath = resolve(CONFIG_DIR, relativePath);
  if (!existsSync(absolutePath)) {
    throw new Error(`Config-Datei fehlt: ${absolutePath}`);
  }

  const content = readFileSync(absolutePath, "utf8");

  try {
    return parse(content) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message : "ungueltiges YAML";
    throw new Error(`Config-Datei ungueltig (${absolutePath}): ${message}`);
  }
}

/**
 * Loads the full application configuration, caching the result.
 *
 * @returns The resolved application configuration.
 */
export function loadConfig(): AppConfig {
  if (cachedConfig) {
    return cachedConfig;
  }

  cachedConfig = {
    prompts: {
      plan: loadYamlFile<PromptTemplateConfig>("prompts/plan.yaml"),
      impl: loadYamlFile<PromptTemplateConfig>("prompts/impl.yaml")
    },
    defaults: loadYamlFile<DefaultsConfig>("defaults.yaml"),
    messages: loadYamlFile<MessagesConfig>("messages.yaml"),
    paths: loadYamlFile<PathsConfig>("paths.yaml")
  };

  return cachedConfig;
}

/**
 * Clears the cached configuration to force a reload.
 */
export function resetConfigCache(): void {
  cachedConfig = null;
}
