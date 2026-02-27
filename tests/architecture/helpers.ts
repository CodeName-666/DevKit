import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export type SourceFile = {
  absolutePath: string;
  relativePath: string;
  content: string;
  lineCount: number;
};

const SOURCE_ROOT = resolve(process.cwd(), "src");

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
