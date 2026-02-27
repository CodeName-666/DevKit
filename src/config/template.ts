type TemplateVars = Record<string, unknown>;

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

function stringifyValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  return "";
}

export function renderTemplate(template: string, vars: TemplateVars): string {
  const sectionsRendered = template.replace(
    /\{\{#([A-Za-z0-9_.]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g,
    (_, sectionPath: string, block: string) => {
      const sectionValue = readPath(vars, sectionPath);
      if (!Array.isArray(sectionValue)) {
        return "";
      }

      return sectionValue
        .map((entry) => renderTemplate(block, { ...vars, ".": entry }))
        .join("");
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
