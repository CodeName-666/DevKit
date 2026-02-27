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

export function resetConfigCache(): void {
  cachedConfig = null;
}
