/**
 * @fileoverview Terminal UI for interactive DevKit sessions.
 *
 * @module tui
 * @packageDocumentation
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { execSync, spawnSync } from "node:child_process";
import { getConfig, renderConfigTemplate } from "./config/loader.js";
import { mergeConfig, type PipelineConfigOverrides } from "./defaults.js";
import { getRun, getRunDiff } from "./manifest.js";
import {
  runImplementPhase,
  runPipeline,
  runPlanPhase,
  runReviewPhase,
  type PipelineResult
} from "./pipeline.js";
import { createProgressReporter } from "./progress.js";

const require = createRequire(import.meta.url);
const { version: VERSION } = require("../package.json") as { version: string };

export type TuiResult = { code: number };
type SessionState = { currentRunId?: string; lastPlanPath?: string; history: string[]; verbose: boolean };

function isExitCommand(input: string): boolean {
  const normalized = input.trim().toLowerCase();
  return normalized === "quit" || normalized === "exit";
}

function formatSessionHistory(history: string[]): string {
  if (history.length === 0) return "Keine Session-History.\n";
  return history.map((entry, index) => `${String(index + 1).padStart(2, "0")}: ${entry}`).concat("").join("\n");
}

function formatRunOutcome(result: PipelineResult, messages: ReturnType<typeof getConfig>["messages"]["tui"]): string {
  if (!result.success) {
    return renderConfigTemplate(messages.runFailed, { error: result.error ?? "Unbekannter Fehler" }) + "\n\n";
  }
  return renderConfigTemplate(messages.runComplete, { runId: result.runId, duration: "~" }) + "\n\n";
}

function parseCommand(input: string): { command: string; value: string } {
  const trimmed = input.trim();
  if (trimmed === "") return { command: "", value: "" };
  const [command, ...rest] = trimmed.split(/\s+/);
  const rawValue = rest.join(" ").trim();
  if (!command) return { command: "", value: "" };
  const quoted =
    (rawValue.startsWith("\"") && rawValue.endsWith("\"")) ||
    (rawValue.startsWith("'") && rawValue.endsWith("'"));
  return { command: command.toLowerCase(), value: quoted ? rawValue.slice(1, -1) : rawValue };
}

function printHelp(): void {
  const lines = [
    "Commands:",
    "  plan \"<task>\"       Nur Plan erstellen",
    "  implement [run-id]    Plan umsetzen (ohne run-id: letzter Run)",
    "  review [run-id]       Review fuer Run ausfuehren",
    "  show [run-id]         Planinhalt anzeigen",
    "  edit [run-id]         Plan im $EDITOR oeffnen",
    "  status                git status --short",
    "  set verbose [on|off]  Verbose-Agent-Output umschalten",
    "  diff [run-id]         git diff (oder Run-Diff)",
    "  history               Run-Historie anzeigen",
    "  help                  Hilfe anzeigen",
    "  exit                  Session beenden",
    "",
    "Hinweis: Unbekannte Eingaben werden als direkte Aufgabe via 'run' ausgefuehrt.",
    ""
  ];
  stdout.write(lines.join("\n"));
}

function resolveSessionRunId(value: string, state: SessionState): string | null {
  if (value !== "") return value;
  return state.currentRunId ?? null;
}

function writeStdoutLine(message: string): void {
  stdout.write(`${message}\n`);
}

async function executeInteractiveCommand(
  commandLine: string,
  state: SessionState,
  config: ReturnType<typeof mergeConfig>,
  messages: ReturnType<typeof getConfig>["messages"]["tui"]
): Promise<boolean> {
  const { command, value } = parseCommand(commandLine);
  if (command === "") return true;
  if (command === "help") {
    printHelp();
    return true;
  }
  if (command === "history") {
    stdout.write(formatSessionHistory(state.history));
    return true;
  }
  if (command === "status") {
    const statusOutput = execSync("git status --short", { cwd: process.cwd(), encoding: "utf8" });
    stdout.write(statusOutput || "Working tree clean\n");
    return true;
  }
  if (command === "set") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "verbose") state.verbose = !state.verbose;
    if (normalized === "verbose on") state.verbose = true;
    if (normalized === "verbose off") state.verbose = false;
    if (!normalized.startsWith("verbose")) {
      stdout.write("Nutzung: set verbose [on|off]\n\n");
      return true;
    }
    stdout.write(`Verbose: ${state.verbose ? "on" : "off"}\n\n`);
    return true;
  }
  if (command === "plan") {
    if (value === "") {
      stdout.write("Fehlender Task. Nutzung: plan \"<task>\"\n\n");
      return true;
    }
    const reporter = createProgressReporter({ verbose: state.verbose, stream: stdout, onStatus: writeStdoutLine });
    const result = await runPlanPhase({ task: value, cwd: process.cwd(), config, reporter, onStatus: writeStdoutLine }).finally(() => reporter.dispose());
    if (result.success) {
      state.currentRunId = result.runId;
      state.lastPlanPath = result.planPath;
    }
    stdout.write(formatRunOutcome(result, messages));
    return true;
  }
  if (command === "implement") {
    const runId = resolveSessionRunId(value, state);
    if (!runId) {
      stdout.write("Keine Run-ID vorhanden. Erst 'plan' ausfuehren oder run-id angeben.\n\n");
      return true;
    }
    const reporter = createProgressReporter({ verbose: state.verbose, stream: stdout, onStatus: writeStdoutLine });
    const result = await runImplementPhase({ runId, cwd: process.cwd(), config, reporter, onStatus: writeStdoutLine }).finally(() => reporter.dispose());
    if (result.success) {
      state.currentRunId = result.runId;
      state.lastPlanPath = result.planPath;
    }
    stdout.write(formatRunOutcome(result, messages));
    return true;
  }
  if (command === "review") {
    const runId = resolveSessionRunId(value, state);
    if (!runId) {
      stdout.write("Keine Run-ID vorhanden. Erst 'plan'/'implement' ausfuehren oder run-id angeben.\n\n");
      return true;
    }
    const reporter = createProgressReporter({ verbose: state.verbose, stream: stdout, onStatus: writeStdoutLine });
    const result = await runReviewPhase({ runId, cwd: process.cwd(), config, reporter, onStatus: writeStdoutLine }).finally(() => reporter.dispose());
    if (!result.success) {
      stdout.write("Review fehlgeschlagen.\n\n");
      return true;
    }
    const details = result.criteria.length > 0 ? result.criteria.map((entry) => `${entry.status}: ${entry.name}${entry.details ? ` - ${entry.details}` : ""}`) : [result.passed ? "pass" : "fail"];
    stdout.write([result.passed ? "Review: pass" : "Review: fail", ...details, ""].join("\n"));
    return true;
  }
  if (command === "show" || command === "edit" || command === "diff") {
    const runId = resolveSessionRunId(value, state);
    if (!runId) {
      stdout.write("Keine Run-ID vorhanden. Erst 'plan' ausfuehren oder run-id angeben.\n\n");
      return true;
    }
    const run = getRun(runId);
    if (!run) {
      stdout.write(`Ungueltige Run-ID: ${runId}\n\n`);
      return true;
    }
    if (command === "show") {
      const planPath = run.planPath;
      const refinementPath = run.refinementPath && existsSync(run.refinementPath) ? run.refinementPath : "";
      const planContent = existsSync(planPath) ? readFileSync(planPath, "utf8") : "<keine plan.md gefunden>";
      const refinementContent = refinementPath ? readFileSync(refinementPath, "utf8") : "";
      stdout.write([`Run-ID: ${run.runId}`, `Task: ${run.task}`, `Status: ${run.status}`, `Plan: ${planPath}`, ...(refinementPath ? [`Refinement: ${refinementPath}`] : []), "", planContent, "", ...(refinementPath ? ["--- Refinement ---", refinementContent, ""] : [])].join("\n"));
      return true;
    }
    if (command === "edit") {
      const editor = process.env.EDITOR || (process.platform === "win32" ? "notepad" : "vi");
      spawnSync(editor, [run.planPath], { stdio: "inherit", shell: process.platform === "win32" });
      return true;
    }
    const diff = await getRunDiff(run);
    if (diff.exitCode !== 0) {
      stdout.write(`${diff.stderr || "Diff konnte nicht erzeugt werden."}\n`);
      return true;
    }
    stdout.write(`${diff.stdout}\n`);
    return true;
  }

  const result = await runPipeline(commandLine, process.cwd(), config, writeStdoutLine, { verbose: state.verbose, outputStream: stdout });
  if (result.success) {
    state.currentRunId = result.runId;
    state.lastPlanPath = result.planPath;
  }
  stdout.write(formatRunOutcome(result, messages));
  return true;
}

async function runLoop(
  rl: readline.Interface,
  messages: ReturnType<typeof getConfig>["messages"]["tui"],
  config: ReturnType<typeof mergeConfig>
): Promise<void> {
  const state: SessionState = { history: [], verbose: false };
  let running = false;

  rl.on("SIGINT", () => {
    if (running) {
      stdout.write("\nAbbruch angefordert. Warte auf Abschluss des aktuellen Schritts...\n");
      return;
    }
    rl.close();
  });

  printHelp();
  while (true) {
    let input = "";
    try {
      input = await rl.question(messages.prompt);
    } catch {
      break;
    }
    const trimmed = input.trim();
    if (trimmed === "") continue;
    if (isExitCommand(trimmed)) break;
    state.history.push(trimmed);
    running = true;
    try {
      const keepRunning = await executeInteractiveCommand(trimmed, state, config, messages);
      if (!keepRunning) break;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unbekannter Fehler";
      stdout.write(`${messages.errorPrefix}${message}\n\n`);
    } finally {
      running = false;
    }
  }
}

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
