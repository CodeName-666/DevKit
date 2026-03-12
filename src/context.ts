import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export type ContextFile = { path: string; content: string };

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
    if (/[[\]{}()+.^$|\\]/.test(current)) {
      expression += `\\${current}`;
      continue;
    }
    expression += current;
  }
  return new RegExp(`${expression}$`);
}

function walkDir(dir: string, files: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(fullPath, files);
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
}

function collectFilesForGlob(pattern: string, cwd: string): string[] {
  const normalized = toPosix(pattern);
  const wildcardIndex = normalized.search(/[*?]/);
  const prefix = wildcardIndex === -1 ? normalized : normalized.slice(0, wildcardIndex);
  const baseDir = prefix === "" ? "." : prefix.endsWith("/") ? prefix.slice(0, -1) : dirname(prefix);
  const root = isAbsolute(baseDir) ? baseDir : resolve(cwd, baseDir);
  if (!existsSync(root)) return [];
  const regex = globToRegExp(normalized);
  const files: string[] = [];
  const candidates: string[] = [];
  walkDir(root, candidates);
  candidates.forEach((candidate) => {
    const rel = toPosix(relative(cwd, candidate));
    if (regex.test(rel)) files.push(candidate);
  });
  return files;
}

export function resolveContext(paths: string[], cwd: string): ContextFile[] {
  const seen = new Set<string>();
  const results: ContextFile[] = [];
  let total = 0;
  const addFile = (filePath: string): void => {
    if (seen.has(filePath)) return;
    if (!existsSync(filePath)) return;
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
      collectFilesForGlob(input, cwd).forEach((filePath) => addFile(filePath));
      return;
    }
    const resolvedPath = isAbsolute(input) ? input : resolve(cwd, input);
    if (!existsSync(resolvedPath)) return;
    const stats = statSync(resolvedPath);
    if (stats.isDirectory()) {
      const files: string[] = [];
      walkDir(resolvedPath, files);
      files.forEach((filePath) => addFile(filePath));
      return;
    }
    addFile(resolvedPath);
  });
  return results;
}
