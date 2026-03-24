/**
 * @fileoverview Default configuration assembly and merge helpers.
 *
 * This module builds agent defaults from YAML presets and merges optional
 * overrides into a pipeline-ready configuration.
 *
 * @module defaults
 * @packageDocumentation
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { getConfig } from "./config/loader.js";
import type { PipelineConfig } from "./config/types.js";
import type {
  AnyAgentConfig,
  ClaudeAgentConfig,
  CodexAgentConfig
} from "./agents/types.js";

/**
 * Optional overrides for pipeline configuration.
 */
export type PipelineConfigOverrides = {
  /** Role-level overrides keyed by planner or implementer. */
  roles?: {
    planner?: Partial<AnyAgentConfig>;
    implementer?: Partial<AnyAgentConfig>;
  };
  /** Shortcut overrides for the Claude role. */
  claude?: Partial<ClaudeAgentConfig>;
  /** Shortcut overrides for the Codex role. */
  codex?: Partial<CodexAgentConfig>;
};
export type ContextFile = { path: string; content: string };

const loadedDefaults = getConfig().defaults;
const MAX_TOTAL_BYTES = 200_000;
const MAX_FILE_BYTES = 50_000;

function toPosix(value: string): string {
  return value.split(sep).join("/");
}

function isGlob(value: string): boolean {
  return /[*?]/.test(value);
}

function globToRegExp(pattern: string): RegExp {
  let expression = "^";
  for (let index = 0; index < pattern.length; index += 1) {
    const current = pattern[index];
    if (!current) continue;
    const next = pattern[index + 1];
    const afterNext = pattern[index + 2];
    if (current === "*" && next === "*") {
      if (afterNext === "/") {
        expression += "(?:.*/)?";
        index += 2;
        continue;
      }
      expression += ".*";
      index += 1;
      continue;
    }
    if (current === "*") {
      expression += "[^/]*";
      continue;
    }
    if (current === "?") {
      expression += ".";
      continue;
    }
    expression += /[[\]{}()+.^$|\\]/.test(current) ? `\\${current}` : current;
  }
  return new RegExp(`${expression}$`);
}

function walkDir(dir: string, files: string[]): void {
  readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) walkDir(fullPath, files);
    else if (entry.isFile()) files.push(fullPath);
  });
}

function collectFilesForGlob(pattern: string, cwd: string): string[] {
  const normalized = toPosix(pattern);
  const wildcardIndex = normalized.search(/[*?]/);
  const prefix = wildcardIndex === -1 ? normalized : normalized.slice(0, wildcardIndex);
  const baseDir = prefix === "" ? "." : prefix.endsWith("/") ? prefix.slice(0, -1) : dirname(prefix);
  const root = isAbsolute(baseDir) ? baseDir : resolve(cwd, baseDir);
  if (!existsSync(root)) return [];
  const files: string[] = [];
  const candidates: string[] = [];
  const regex = globToRegExp(normalized);
  walkDir(root, candidates);
  candidates.forEach((candidate) => {
    if (regex.test(toPosix(relative(cwd, candidate)))) files.push(candidate);
  });
  return files;
}

/**
 * Default Claude configuration with the required discriminator.
 */
export const DEFAULT_CLAUDE_CONFIG: ClaudeAgentConfig = {
  type: "claude",
  ...loadedDefaults.agentPresets.claude
};

/**
 * Default Codex configuration with the required discriminator.
 */
export const DEFAULT_CODEX_CONFIG: CodexAgentConfig = {
  type: "codex",
  ...loadedDefaults.agentPresets.codex
};

/**
 * Default pipeline configuration derived from YAML defaults.
 */
export const DEFAULTS: PipelineConfig = {
  roles: {
    planner: loadedDefaults.roles.planner,
    implementer: loadedDefaults.roles.implementer,
    reviewer: loadedDefaults.roles.reviewer
  }
};

/**
 * Creates a fully typed agent config by applying overrides to defaults.
 *
 * @param type - Agent type discriminator.
 * @param overrides - Optional configuration overrides.
 * @returns A fully populated agent config.
 */
export function createAgentConfig(
  type: "claude",
  overrides?: Partial<ClaudeAgentConfig>
): ClaudeAgentConfig;
export function createAgentConfig(
  type: "codex",
  overrides?: Partial<CodexAgentConfig>
): CodexAgentConfig;
export function createAgentConfig(
  type: "claude" | "codex",
  overrides?: Partial<AnyAgentConfig>
): AnyAgentConfig;
export function createAgentConfig(
  type: "claude" | "codex",
  overrides: Partial<AnyAgentConfig> = {}
): AnyAgentConfig {
  if (type === "claude") {
    return {
      ...DEFAULT_CLAUDE_CONFIG,
      ...(overrides as Partial<ClaudeAgentConfig>),
      type: "claude"
    };
  }

  return {
    ...DEFAULT_CODEX_CONFIG,
    ...(overrides as Partial<CodexAgentConfig>),
    type: "codex"
  };
}

/**
 * Merges a role config with optional overrides, respecting type changes.
 */
function mergeRoleConfig(
  base: AnyAgentConfig,
  override?: Partial<AnyAgentConfig>
): AnyAgentConfig {
  if (!override) {
    return base;
  }

  if (override.type && override.type !== base.type) {
    return createAgentConfig(override.type, override);
  }

  if (base.type === "claude") {
    return {
      ...base,
      ...(override as Partial<ClaudeAgentConfig>),
      type: "claude"
    };
  }

  return {
    ...base,
    ...(override as Partial<CodexAgentConfig>),
    type: "codex"
  };
}

/**
 * Merges user overrides into the default pipeline configuration.
 *
 * @param overrides - Optional overrides for roles or specific providers.
 * @returns The resolved pipeline configuration.
 */
export function mergeConfig(
  overrides: PipelineConfigOverrides = {}
): PipelineConfig {
  const plannerOverride = overrides.roles?.planner ?? (overrides.claude
    ? { type: "claude", ...overrides.claude }
    : undefined);
  const implementerOverride = overrides.roles?.implementer ?? (overrides.codex
    ? { type: "codex", ...overrides.codex }
    : undefined);

  return {
    roles: {
      planner: mergeRoleConfig(DEFAULTS.roles.planner, plannerOverride),
      implementer: mergeRoleConfig(DEFAULTS.roles.implementer, implementerOverride),
      reviewer: DEFAULTS.roles.reviewer
    }
  };
}

export function resolveContext(paths: string[], cwd: string): ContextFile[] {
  const seen = new Set<string>();
  const results: ContextFile[] = [];
  let total = 0;
  const addFile = (filePath: string): void => {
    if (seen.has(filePath) || !existsSync(filePath)) return;
    const stats = statSync(filePath);
    if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return;
    const content = readFileSync(filePath, "utf8");
    const size = Buffer.byteLength(content, "utf8");
    if (total + size > MAX_TOTAL_BYTES) return;
    total += size;
    seen.add(filePath);
    results.push({ path: relative(cwd, filePath), content });
  };
  paths.forEach((input) => {
    if (isGlob(input)) {
      collectFilesForGlob(input, cwd).forEach(addFile);
      return;
    }
    const resolvedPath = isAbsolute(input) ? input : resolve(cwd, input);
    if (!existsSync(resolvedPath)) return;
    const stats = statSync(resolvedPath);
    if (stats.isDirectory()) {
      const files: string[] = [];
      walkDir(resolvedPath, files);
      files.forEach(addFile);
      return;
    }
    addFile(resolvedPath);
  });
  return results;
}
