/**
 * @fileoverview Runtime accessors for configuration and templates.
 *
 * This module provides a stable surface for config access so callers do not
 * depend directly on loader or template internals.
 *
 * @module config/runtime
 * @packageDocumentation
 */
import { loadConfig, resetConfigCache } from "./loader.js";
import { renderTemplate } from "./template.js";
import type { AppConfig } from "./types.js";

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
