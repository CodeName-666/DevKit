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
type StructuredTask = { file: string; action: string; description: string };
type StructuredDecision = { question: string; decision: string; reason: string };
type StructuredFollowUp = { title: string; reason: string };
type StructuredRefinement = {
  goal: string;
  vision_alignment: string;
  architecture_impact: {
    files_current: number;
    files_after: number;
    new_files: string[];
    modified_files: string[];
    loc_estimate: string;
    call_depth_ok: boolean;
    import_budget_ok: boolean;
    budget_notes: string;
  };
  current_state: string;
  target_state: string;
  resolved_questions: StructuredDecision[];
  risks: string[];
  acceptance: string[];
  tasks: StructuredTask[];
  follow_up: StructuredFollowUp[];
  open_questions: string[];
};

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

function readObject(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`ungueltiges Objekt fuer ${name}`);
  return value as Record<string, unknown>;
}

function readString(value: unknown, name: string): string {
  if (typeof value !== "string") throw new Error(`ungueltiger String fuer ${name}`);
  return value;
}

function readNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`ungueltige Zahl fuer ${name}`);
  return value;
}

function readBoolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new Error(`ungueltiger Boolean fuer ${name}`);
  return value;
}

function readStringList(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) throw new Error(`ungueltige String-Liste fuer ${name}`);
  return value as string[];
}

function readObjectList<T>(value: unknown, name: string, map: (entry: unknown, index: number) => T): T[] {
  if (!Array.isArray(value)) throw new Error(`ungueltige Objekt-Liste fuer ${name}`);
  return value.map(map);
}

export function parseStructuredRefinement(raw: string): StructuredRefinement {
  const parsed = readObject(JSON.parse(raw) as unknown, "refinement");
  const impact = readObject(parsed.architecture_impact, "architecture_impact");
  return {
    goal: readString(parsed.goal, "goal"),
    vision_alignment: readString(parsed.vision_alignment, "vision_alignment"),
    architecture_impact: {
      files_current: readNumber(impact.files_current, "architecture_impact.files_current"),
      files_after: readNumber(impact.files_after, "architecture_impact.files_after"),
      new_files: readStringList(impact.new_files, "architecture_impact.new_files"),
      modified_files: readStringList(impact.modified_files, "architecture_impact.modified_files"),
      loc_estimate: readString(impact.loc_estimate, "architecture_impact.loc_estimate"),
      call_depth_ok: readBoolean(impact.call_depth_ok, "architecture_impact.call_depth_ok"),
      import_budget_ok: readBoolean(impact.import_budget_ok, "architecture_impact.import_budget_ok"),
      budget_notes: readString(impact.budget_notes, "architecture_impact.budget_notes")
    },
    current_state: readString(parsed.current_state, "current_state"),
    target_state: readString(parsed.target_state, "target_state"),
    resolved_questions: readObjectList(parsed.resolved_questions, "resolved_questions", (entry, index) => { const item = readObject(entry, `resolved_questions[${index}]`); return { question: readString(item.question, `resolved_questions[${index}].question`), decision: readString(item.decision, `resolved_questions[${index}].decision`), reason: readString(item.reason, `resolved_questions[${index}].reason`) }; }),
    risks: readStringList(parsed.risks, "risks"),
    acceptance: readStringList(parsed.acceptance, "acceptance"),
    tasks: readObjectList(parsed.tasks, "tasks", (entry, index) => { const item = readObject(entry, `tasks[${index}]`); return { file: readString(item.file, `tasks[${index}].file`), action: readString(item.action, `tasks[${index}].action`), description: readString(item.description, `tasks[${index}].description`) }; }),
    follow_up: readObjectList(parsed.follow_up, "follow_up", (entry, index) => { const item = readObject(entry, `follow_up[${index}]`); return { title: readString(item.title, `follow_up[${index}].title`), reason: readString(item.reason, `follow_up[${index}].reason`) }; }),
    open_questions: readStringList(parsed.open_questions, "open_questions")
  };
}

export function renderStructuredPlanMarkdown(refinement: StructuredRefinement): string {
  const taskLines = refinement.tasks.length === 0 ? ["Keine konkreten Tasks definiert. Details siehe refinement.json."] : refinement.tasks.map((task, index) => `${index + 1}. \`${task.file}\` - ${task.action}: ${task.description}`);
  const acceptanceLines = refinement.acceptance.length === 0 ? ["- Keine Abnahmekriterien definiert. Details siehe refinement.json."] : refinement.acceptance.map((entry) => `- ${entry}`);
  return [`# Plan: ${refinement.goal}`, "", "## Kurzbeschreibung", refinement.target_state, "", "## Verbindliche Quelle", "Dieser Structured-Run wird durch `refinement.json` gesteuert.", "Bei Widerspruechen gilt immer `refinement.json`.", "", "## Aktueller Stand", refinement.current_state, "", "## Umsetzungsschritte", ...taskLines, "", "## Abnahmekriterien", ...acceptanceLines, "", "## Hinweise", "Weitere Details, Risiken und offene Fragen stehen in `refinement.json`.", ""].join("\n");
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
