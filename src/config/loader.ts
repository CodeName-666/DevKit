/**
 * @fileoverview YAML configuration loader with template rendering helpers.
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
  PlanTemplate,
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

export function loadTemplate(name: string): PlanTemplate {
  return loadYamlFile<PlanTemplate>(`templates/${name}.yaml`);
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
      impl: loadYamlFile<PromptTemplateConfig>("prompts/impl.yaml"),
      taskImpl: loadYamlFile<PromptTemplateConfig>("prompts/task-impl.yaml"),
      review: loadYamlFile<PromptTemplateConfig>("prompts/review.yaml"),
      refine: loadYamlFile<PromptTemplateConfig>("prompts/refine.yaml")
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

/**
 * Template variables keyed by name, used for prompt rendering.
 */
type TemplateVars = Record<string, unknown>;

/**
 * Reads a dotted path from an unknown source object.
 */
function readPath(source: unknown, path: string): unknown {
  if (path === ".") {
    if (source && typeof source === "object" && "." in source) {
      return (source as Record<string, unknown>)["."];
    }

    return source;
  }

  const segments = path.split(".");
  let current: unknown = source;

  for (const segment of segments) {
    if (!current || typeof current !== "object") {
      return undefined;
    }

    current = (current as Record<string, unknown>)[segment];
  }

  return current;
}

/**
 * Converts primitive values into template-safe strings.
 */
function stringifyValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  return "";
}

function warnMissingTemplateValue(key: string): void {
  console.error(`Warnung: Template-Variable konnte nicht aufgeloest werden: ${key}`);
}

/**
 * Renders a template string using the provided variables.
 *
 * @param template - Template string containing placeholders.
 * @param vars - Context object available to template tokens.
 * @returns The rendered template.
 */
export function renderTemplate(template: string, vars: TemplateVars): string {
  const sectionsRendered = template.replace(
    /\{\{#([A-Za-z0-9_.]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g,
    (_, sectionPath: string, block: string) => {
      const sectionValue = readPath(vars, sectionPath);
      if (Array.isArray(sectionValue)) {
        return sectionValue
          .map((entry) => renderTemplate(block, { ...vars, ...(entry && typeof entry === "object" ? entry as Record<string, unknown> : {}), ".": entry }))
          .join("");
      }

      if (sectionValue) {
        return renderTemplate(block, vars);
      }

      return "";
    }
  );

  return sectionsRendered.replace(/\{\{([A-Za-z0-9_.]+|\.)\}\}/g, (match, key) => {
    const value = readPath(vars, key);
    if (value === undefined || value === null) {
      warnMissingTemplateValue(key);
      return match;
    }

    return stringifyValue(value);
  });
}

/**
 * Returns the cached application configuration.
 *
 * @returns The loaded configuration object.
 */
export function getConfig(): AppConfig {
  return loadConfig();
}

/**
 * Renders a configuration-backed template.
 *
 * @param template - Template string containing placeholders.
 * @param values - Values available to the template.
 * @returns The rendered template string.
 */
export function renderConfigTemplate(
  template: string,
  values: Record<string, unknown>
): string {
  return renderTemplate(template, values);
}

/**
 * Clears the cached configuration to force a reload on next access.
 */
export function clearConfigCache(): void {
  resetConfigCache();
}
