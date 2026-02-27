import { loadConfig, resetConfigCache } from "./loader.js";
import { renderTemplate } from "./template.js";
import type { AppConfig } from "./types.js";

export function getConfig(): AppConfig {
  return loadConfig();
}

export function renderConfigTemplate(
  template: string,
  values: Record<string, unknown>
): string {
  return renderTemplate(template, values);
}

export function clearConfigCache(): void {
  resetConfigCache();
}
