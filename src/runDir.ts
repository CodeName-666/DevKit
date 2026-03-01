import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { getConfig } from "./config/runtime.js";

export type RunDir = {
  id: string;
  basePath: string;
  planPath: string;
  configPath: string;
  plannerStdoutPath: string;
  plannerStderrPath: string;
  implementerStdoutPath: string;
  implementerStderrPath: string;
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
  const plannerStdoutPath = join(basePath, paths.files.plannerStdout);
  const plannerStderrPath = join(basePath, paths.files.plannerStderr);
  const implementerStdoutPath = join(basePath, paths.files.implementerStdout);
  const implementerStderrPath = join(basePath, paths.files.implementerStderr);

  mkdirSync(basePath, { recursive: true });

  return {
    id,
    basePath,
    planPath,
    configPath,
    plannerStdoutPath,
    plannerStderrPath,
    implementerStdoutPath,
    implementerStderrPath
  };
}
