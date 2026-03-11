/**
 * @fileoverview Run directory creation helpers.
 *
 * This module derives a timestamped run directory layout from configuration
 * so pipeline runs can persist plans, configs, and agent output predictably.
 *
 * @module runDir
 * @packageDocumentation
 */
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { getConfig } from "./config/loader.js";

/**
 * Resolved paths for a single DevKit run directory.
 */
export type RunDir = {
  /** Timestamp-based identifier used as the directory name. */
  id: string;
  /** Absolute path to the run directory. */
  basePath: string;
  /** Path to the plan output file. */
  planPath: string;
  /** Path to the structured refinement output file. */
  refinementPath: string;
  /** Path to the resolved configuration snapshot. */
  configPath: string;
  /** Path to the planner stdout capture. */
  plannerStdoutPath: string;
  /** Path to the planner stderr capture. */
  plannerStderrPath: string;
  /** Path to the implementer stdout capture. */
  implementerStdoutPath: string;
  /** Path to the implementer stderr capture. */
  implementerStderrPath: string;
};

/**
 * Zero-pads date fields for stable timestamp formatting.
 */
function pad(value: number): string {
  return value.toString().padStart(2, "0");
}

/**
 * Substitutes a timestamp token using the provided date.
 */
function replaceTimestampToken(token: string, date: Date): string {
  const map: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    MM: pad(date.getMonth() + 1),
    DD: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds())
  };

  return map[token] ?? token;
}

/**
 * Formats a run identifier based on the configured timestamp format.
 *
 * @param date - Optional date override for deterministic formatting.
 * @returns A timestamp string suitable for directory naming.
 */
export function formatTimestampId(date: Date = new Date()): string {
  const format = getConfig().paths.runDirectory.timestampFormat;
  return format.replace(/YYYY|MM|DD|HH|mm|ss/g, (token) =>
    replaceTimestampToken(token, date)
  );
}

/**
 * Creates a new run directory and returns all derived paths.
 *
 * @param cwd - Project root used to resolve the run directory.
 * @returns The resolved run directory paths.
 */
export function createRunDir(cwd: string): RunDir {
  const paths = getConfig().paths;
  const id = formatTimestampId();
  const basePath = resolve(cwd, paths.runDirectory.base, paths.runDirectory.subdir, id);
  const planPath = join(basePath, paths.files.plan);
  const refinementPath = join(basePath, paths.files.refinement);
  const configPath = join(basePath, paths.files.config);
  const plannerStdoutPath = join(basePath, paths.files.plannerStdout);
  const plannerStderrPath = join(basePath, paths.files.plannerStderr);
  const implementerStdoutPath = join(basePath, paths.files.implementerStdout);
  const implementerStderrPath = join(basePath, paths.files.implementerStderr);

  mkdirSync(basePath, { recursive: true });

  return {
    id,
    basePath,
    planPath,
    refinementPath,
    configPath,
    plannerStdoutPath,
    plannerStderrPath,
    implementerStdoutPath,
    implementerStderrPath
  };
}

/**
 * Resolves paths for an existing run directory without creating it.
 *
 * @param cwd - Project root used to resolve the run directory.
 * @param runId - Run identifier to resolve.
 * @returns The resolved run directory paths.
 */
export function resolveRunDir(cwd: string, runId: string): RunDir {
  const paths = getConfig().paths;
  const basePath = resolve(cwd, paths.runDirectory.base, paths.runDirectory.subdir, runId);
  const planPath = join(basePath, paths.files.plan);
  const refinementPath = join(basePath, paths.files.refinement);
  const configPath = join(basePath, paths.files.config);
  const plannerStdoutPath = join(basePath, paths.files.plannerStdout);
  const plannerStderrPath = join(basePath, paths.files.plannerStderr);
  const implementerStdoutPath = join(basePath, paths.files.implementerStdout);
  const implementerStderrPath = join(basePath, paths.files.implementerStderr);

  return {
    id: runId,
    basePath,
    planPath,
    refinementPath,
    configPath,
    plannerStdoutPath,
    plannerStderrPath,
    implementerStdoutPath,
    implementerStderrPath
  };
}
