/**
 * @fileoverview Terminal UI for interactive DevKit sessions.
 *
 * Provides a readline-based input loop that executes tasks
 * sequentially without restarting the application.
 *
 * @module tui
 * @packageDocumentation
 */
import * as readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createRequire } from "node:module";
import { getConfig, renderConfigTemplate } from "./config/runtime.js";
import { mergeConfig, type PipelineConfigOverrides } from "./defaults.js";
import { runPipeline, type PipelineResult } from "./pipeline.js";
import type { TuiMessagesConfig } from "./config/types.js";

const require = createRequire(import.meta.url);
const { version: VERSION } = require("../package.json") as { version: string };

/**
 * Result of running the TUI session.
 */
export type TuiResult = {
  /** Exit code for the process. */
  code: number;
};

type TaskPromptResult =
  | { kind: "task"; value: string }
  | { kind: "skip" }
  | { kind: "exit" };

/**
 * Checks if input is an exit command.
 */
function isExitCommand(input: string): boolean {
  const normalized = input.trim().toLowerCase();
  return normalized === "quit" || normalized === "exit";
}

async function readTask(
  rl: readline.Interface,
  prompt: string
): Promise<TaskPromptResult> {
  try {
    const input = await rl.question(prompt);
    const trimmed = input.trim();
    if (trimmed === "") {
      return { kind: "skip" };
    }
    if (isExitCommand(trimmed)) {
      return { kind: "exit" };
    }
    return { kind: "task", value: trimmed };
  } catch {
    return { kind: "exit" };
  }
}

function formatRunOutcome(result: PipelineResult, messages: TuiMessagesConfig): string {
  if (result.success) {
    return (
      renderConfigTemplate(messages.runComplete, {
        runId: result.runId,
        duration: "~"
      }) + "\n\n"
    );
  }

  return (
    renderConfigTemplate(messages.runFailed, {
      error: result.error ?? "Unbekannter Fehler"
    }) + "\n\n"
  );
}

async function runLoop(
  rl: readline.Interface,
  messages: TuiMessagesConfig,
  config: ReturnType<typeof mergeConfig>
): Promise<void> {
  let currentAbortController: AbortController | null = null;

  rl.on("SIGINT", () => {
    if (currentAbortController) {
      currentAbortController.abort();
      stdout.write("\n");
      return;
    }
    rl.close();
  });

  while (true) {
    const next = await readTask(rl, messages.prompt);
    if (next.kind === "exit") {
      break;
    }
    if (next.kind === "skip") {
      continue;
    }

    currentAbortController = new AbortController();

    try {
      const result = await runPipeline(
        next.value,
        process.cwd(),
        config,
        (message) => {
          stdout.write(`${message}\n`);
        }
      );
      stdout.write(formatRunOutcome(result, messages));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unbekannter Fehler";
      stdout.write(`${messages.errorPrefix}${message}\n\n`);
    } finally {
      currentAbortController = null;
    }
  }
}

/**
 * Runs the interactive TUI loop.
 *
 * @param overrides - Optional pipeline configuration overrides.
 * @returns Exit code when the TUI terminates.
 */
export async function runTui(
  overrides: PipelineConfigOverrides = {}
): Promise<TuiResult> {
  const messages = getConfig().messages.tui;
  const config = mergeConfig(overrides);
  const rl = readline.createInterface({
    input: stdin,
    output: stdout,
    terminal: true
  });

  stdout.write(`\n  DevKit v${VERSION}\n`);
  stdout.write(`  ${messages.ready}\n\n`);

  await runLoop(rl, messages, config);

  rl.close();
  stdout.write(`\n${messages.goodbye}\n`);

  return { code: 0 };
}
