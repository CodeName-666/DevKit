import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { getConfig } from "./config/runtime.js";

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

export function formatTimestampId(date: Date = new Date()): string {
  const format = getConfig().paths.runDirectory.timestampFormat;
  return format.replace(/YYYY|MM|DD|HH|mm|ss/g, (token) =>
    replaceTimestampToken(token, date)
  );
}

export function createRunDir(cwd: string): RunDir {
  const paths = getConfig().paths;
  const id = formatTimestampId();
  const basePath = resolve(cwd, paths.runDirectory.base, paths.runDirectory.subdir, id);
  const planPath = join(basePath, paths.files.plan);
  const configPath = join(basePath, paths.files.config);
  const claudeStdoutPath = join(basePath, paths.files.claudeStdout);
  const claudeStderrPath = join(basePath, paths.files.claudeStderr);
  const codexStdoutPath = join(basePath, paths.files.codexStdout);
  const codexStderrPath = join(basePath, paths.files.codexStderr);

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
