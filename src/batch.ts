import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { mergeConfig } from "./defaults.js";
import { runPipeline } from "./pipeline.js";

export type BatchConfig = { tasks: string[]; stopOnError?: boolean };
export type BatchResult = {
  total: number;
  successful: number;
  failed: number;
  results: Array<{ task: string; runId: string; status: string }>;
};

export async function runBatch(configPath: string): Promise<BatchResult> {
  const absolutePath = resolve(process.cwd(), configPath);
  const parsed = parse(readFileSync(absolutePath, "utf8")) as BatchConfig;
  const tasks = parsed.tasks ?? [];
  const stopOnError = parsed.stopOnError ?? false;
  const results: Array<{ task: string; runId: string; status: string }> = [];
  let successful = 0;
  let failed = 0;
  const config = mergeConfig({});
  for (const task of tasks) {
    const runResult = await runPipeline(task, process.cwd(), config, (message) => {
      process.stderr.write(`${message}\n`);
    });
    const status = runResult.success ? "success" : "error";
    results.push({ task, runId: runResult.runId, status });
    if (runResult.success) {
      successful += 1;
    } else {
      failed += 1;
      if (stopOnError) break;
    }
  }
  return { total: results.length, successful, failed, results };
}
