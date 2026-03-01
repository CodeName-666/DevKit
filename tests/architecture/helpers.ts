/**
 * @fileoverview Helpers for architecture test suites.
 *
 * Provides file discovery, import extraction, and path resolution utilities
 * used by structure and dependency tests.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/**
 * Snapshot of a source file used by architecture tests.
 */
export type SourceFile = {
  /** Absolute path to the file on disk. */
  absolutePath: string;
  /** Path relative to the source root. */
  relativePath: string;
  /** Full file contents. */
  content: string;
  /** Line count, excluding a trailing newline. */
  lineCount: number;
};

const SOURCE_ROOT = resolve(process.cwd(), "src");

/**
 * Recursively collects all TypeScript files under a directory.
 */
function readTsFilesRecursively(directoryPath: string): string[] {
  if (!existsSync(directoryPath)) {
    return [];
  }

  const entries = readdirSync(directoryPath, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const entryPath = join(directoryPath, entry.name);

    if (entry.isDirectory()) {
      files.push(...readTsFilesRecursively(entryPath));
      continue;
    }

    if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(entryPath);
    }
  }

  return files;
}

/**
 * Reads all source files under the src directory.
 *
 * @returns A list of source file snapshots.
 */
export function getSourceFiles(): SourceFile[] {
  const absolutePaths = readTsFilesRecursively(SOURCE_ROOT);

  return absolutePaths.map((absolutePath) => {
    const content = readFileSync(absolutePath, "utf8");
    const normalized = content.endsWith("\n") ? content.slice(0, -1) : content;

    return {
      absolutePath,
      relativePath: relative(SOURCE_ROOT, absolutePath),
      content,
      lineCount: normalized === "" ? 0 : normalized.split("\n").length
    };
  });
}

/**
 * Extracts relative project import specifiers from source code.
 *
 * @param sourceCode - Raw source code to scan.
 * @returns A list of relative import specifiers.
 */
export function getProjectImports(sourceCode: string): string[] {
  const matches = sourceCode.matchAll(/from\s+["']([^"']+)["']/g);
  const imports: string[] = [];

  for (const match of matches) {
    const specifier = match[1];
    if (!specifier) {
      continue;
    }

    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      imports.push(specifier);
    }
  }

  return imports;
}

/**
 * Resolves a relative import specifier to a known file, if present.
 *
 * @param fromFilePath - File that declares the import.
 * @param importSpecifier - Relative import path from the file.
 * @param knownFiles - Set of absolute file paths in the project.
 * @returns The resolved absolute path or null when not found.
 */
export function resolveImport(
  fromFilePath: string,
  importSpecifier: string,
  knownFiles: Set<string>
): string | null {
  const basePath = resolve(dirname(fromFilePath), importSpecifier);
  const candidates = [
    `${basePath}.ts`,
    join(basePath, "index.ts"),
    basePath
  ];

  for (const candidate of candidates) {
    if (knownFiles.has(candidate)) {
      return candidate;
    }
  }

  return null;
}
