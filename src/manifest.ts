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
  gitCommitBefore: string;
  gitCommitAfter?: string;
};

export type RunManifest = { runs: RunEntry[] };

function getManifestPath(): string {
  return resolve(process.cwd(), getConfig().paths.manifest);
}

export function loadManifest(): RunManifest {
  const manifestPath = getManifestPath();
  if (!existsSync(manifestPath)) {
    return { runs: [] };
  }
  const content = readFileSync(manifestPath, "utf8");
  return JSON.parse(content) as RunManifest;
}

export function saveRun(run: RunEntry): void {
  const manifestPath = getManifestPath();
  const manifest = loadManifest();
  const existingIndex = manifest.runs.findIndex((entry) => entry.runId === run.runId);
  if (existingIndex >= 0) {
    manifest.runs[existingIndex] = run;
  } else {
    manifest.runs.push(run);
  }
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
}

export function getRun(runId: string): RunEntry | undefined {
  return loadManifest().runs.find((entry) => entry.runId === runId);
}

export async function getRunDiff(run: RunEntry): Promise<SubprocessResult> {
  const range = run.gitCommitAfter ? `${run.gitCommitBefore}..${run.gitCommitAfter}` : run.gitCommitBefore;
  return runSubprocess({ command: "git", args: ["diff", range], cwd: process.cwd() });
}

export async function hasUncommittedChanges(): Promise<boolean> {
  const result = await runSubprocess({
    command: "git",
    args: ["status", "--porcelain", "--untracked-files=all"],
    cwd: process.cwd()
  });
  return result.exitCode === 0 && result.stdout.trim() !== "";
}

export async function resetToCommit(commit: string): Promise<SubprocessResult> {
  return runSubprocess({ command: "git", args: ["reset", "--hard", commit], cwd: process.cwd() });
}
