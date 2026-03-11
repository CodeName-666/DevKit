import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { getConfig } from "./config/loader.js";
import { runSubprocess, type SubprocessResult } from "./subprocess.js";

export type RunEntry = {
  runId: string;
  task: string;
  status: "success" | "error" | "aborted";
  startedAt: string;
  completedAt: string;
  planPath: string;
  refinementPath?: string;
  gitCommitBefore: string;
  gitCommitAfter?: string;
};

export type RunManifest = { runs: RunEntry[] };

function getManifestPath(cwd = process.cwd()): string {
  return resolve(cwd, getConfig().paths.manifest);
}

export function loadManifest(cwd = process.cwd()): RunManifest {
  const manifestPath = getManifestPath(cwd);
  if (!existsSync(manifestPath)) {
    return { runs: [] };
  }
  const content = readFileSync(manifestPath, "utf8");
  return JSON.parse(content) as RunManifest;
}

export function saveRun(run: RunEntry, cwd = process.cwd()): void {
  const manifestPath = getManifestPath(cwd);
  const manifest = loadManifest(cwd);
  const existingIndex = manifest.runs.findIndex((entry) => entry.runId === run.runId);
  if (existingIndex >= 0) {
    manifest.runs[existingIndex] = run;
  } else {
    manifest.runs.push(run);
  }
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
}

export function getRun(runId: string, cwd = process.cwd()): RunEntry | undefined {
  return loadManifest(cwd).runs.find((entry) => entry.runId === runId);
}

export async function getRunDiff(run: RunEntry, cwd = process.cwd()): Promise<SubprocessResult> {
  const range = run.gitCommitAfter ? `${run.gitCommitBefore}..${run.gitCommitAfter}` : run.gitCommitBefore;
  return runSubprocess({ command: "git", args: ["diff", range], cwd });
}

export async function hasUncommittedChanges(cwd = process.cwd()): Promise<boolean> {
  const result = await runSubprocess({
    command: "git",
    args: ["status", "--porcelain", "--untracked-files=all"],
    cwd
  });
  return result.exitCode === 0 && result.stdout.trim() !== "";
}

export async function resetToCommit(commit: string, cwd = process.cwd()): Promise<SubprocessResult> {
  return runSubprocess({ command: "git", args: ["reset", "--hard", commit], cwd });
}
