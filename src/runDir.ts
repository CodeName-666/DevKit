import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export type RunDir = {
  id: string;
  basePath: string;
  planPath: string;
  configPath: string;
  claudeStdoutPath: string;
  claudeStderrPath: string;
  codexStdoutPath: string;
  codexStderrPath: string;
};

function pad(value: number): string {
  return value.toString().padStart(2, "0");
}

export function formatTimestampId(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hour = pad(date.getHours());
  const minute = pad(date.getMinutes());
  const second = pad(date.getSeconds());

  return `${year}-${month}-${day}_${hour}-${minute}-${second}`;
}

export function createRunDir(cwd: string): RunDir {
  const id = formatTimestampId();
  const basePath = resolve(cwd, ".agent", "run", id);
  const planPath = join(basePath, "plan.md");
  const configPath = join(basePath, "config.json");
  const claudeStdoutPath = join(basePath, "claude.stdout");
  const claudeStderrPath = join(basePath, "claude.stderr");
  const codexStdoutPath = join(basePath, "codex.stdout");
  const codexStderrPath = join(basePath, "codex.stderr");

  mkdirSync(basePath, { recursive: true });

  return {
    id,
    basePath,
    planPath,
    configPath,
    claudeStdoutPath,
    claudeStderrPath,
    codexStdoutPath,
    codexStderrPath
  };
}
