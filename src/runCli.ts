#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { stdin, stdout } from "node:process";
import { getConfig, loadTemplate, renderConfigTemplate } from "./config/loader.js";
import { createAgentConfig, mergeConfig, type PipelineConfigOverrides } from "./defaults.js";
import { formatRunDetails, getRun, getRunDiff, hasUncommittedChanges, loadManifest, readParallelState, resetToCommit, resolveRunDir, type RunEntry } from "./runDir.js";
import { runBatch, runImplementPhase, runParallelImplementPhase, runPipeline, runPlanPhase, runReplanPhase, runResumePhase } from "./pipeline.js";
import { createProgressReporter } from "./progress.js";
export type CliResult = { code: number; stdout: string; stderr: string };
type ParsedRunArgs = { task: string; overrides: PipelineConfigOverrides; review?: boolean; autoFix?: boolean; dryRun?: boolean; structured?: boolean; parallel?: boolean; concurrency?: number; verbose?: boolean; context: string[]; template?: string; scopePaths?: string[]; strictScope?: boolean; error?: string };
type ParsedRunIdArgs = { runId: string; feedback?: string; scopePaths?: string[]; strictScope?: boolean; parallel?: boolean; concurrency?: number; verbose?: boolean; skipTypecheck?: boolean; error?: string };
const require = createRequire(import.meta.url);
const { version: VERSION } = require("../package.json") as { version: string };
const formatMessage = (template: string, values: Record<string, unknown> = {}): string => renderConfigTemplate(template, values);
const isAgentType = (value: string): value is "claude" | "codex" => value === "claude" || value === "codex";
const writeStderrLine = (message: string): void => { process.stderr.write(`${message}\n`); };
function createCliReporter(verbose?: boolean) { return createProgressReporter({ verbose: Boolean(verbose), stream: process.stderr, onStatus: writeStderrLine }); }
function loadRunConfig(cwd: string, runId: string) { const runPaths = resolveRunDir(cwd, runId); try { return existsSync(runPaths.configPath) ? JSON.parse(readFileSync(runPaths.configPath, "utf8")) as ReturnType<typeof mergeConfig> : mergeConfig({}); } catch { return mergeConfig({}); } }
function parseRunArgs(args: string[]): ParsedRunArgs {
  const taskParts: string[] = [];
  const overrides: PipelineConfigOverrides = {};
  const errors = getConfig().messages.cli.errors;
  let review = false; let autoFix = false; let dryRun = false; let strictScope = false; let verbose = false; let structured = false; let parallel = false; let concurrency: number | undefined; const context: string[] = []; const scopePaths: string[] = []; let template: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const current = args[i];
    if (!current) continue;
    if (current === "--review") { review = true; continue; }
    if (current === "--auto-fix") { autoFix = true; continue; }
    if (current === "--dry-run") { dryRun = true; continue; }
    if (current === "--structured") { structured = true; continue; }
    if (current === "--parallel") { parallel = true; continue; }
    if (current === "--concurrency") { const value = args[i + 1]; const parsed = value ? Number(value) : NaN; if (!value || !Number.isInteger(parsed) || parsed <= 0) return { task: "", overrides, context, scopePaths, strictScope, error: formatMessage(errors.invalidConcurrency, { value: value ?? "" }) }; concurrency = parsed; i += 1; continue; }
    if (current === "--verbose") { verbose = true; continue; }
    if (current === "--strict-scope") { strictScope = true; continue; }
    if (current === "--context") { const value = args[i + 1]; if (!value) return { task: "", overrides, context, error: errors.missingContext }; context.push(value); i += 1; continue; }
    if (current === "--scope") { const value = args[i + 1]; if (!value) return { task: "", overrides, context, scopePaths, strictScope, error: errors.missingScope }; scopePaths.push(value); i += 1; continue; }
    if (current === "--template") { const value = args[i + 1]; if (!value) return { task: "", overrides, context, error: errors.missingTemplate }; template = value; i += 1; continue; }
    if (current === "--tools") { const value = args[i + 1]; if (!value) return { task: "", overrides, context, error: errors.missingTools }; overrides.roles = { ...(overrides.roles ?? {}), planner: { ...(overrides.roles?.planner ?? {}), allowedTools: value } }; i += 1; continue; }
    if (current === "--planner") { const value = args[i + 1]; if (!value) return { task: "", overrides, context, error: errors.missingPlanner }; if (!isAgentType(value)) return { task: "", overrides, context, error: formatMessage(errors.unknownOption, { option: `${current} ${value}` }) }; overrides.roles = { ...(overrides.roles ?? {}), planner: createAgentConfig(value) }; i += 1; continue; }
    if (current === "--planner-model") { const value = args[i + 1]; if (!value) return { task: "", overrides, context, error: errors.missingPlannerModel }; overrides.roles = { ...(overrides.roles ?? {}), planner: { ...(overrides.roles?.planner ?? {}), model: value } }; i += 1; continue; }
    if (current === "--implementer") { const value = args[i + 1]; if (!value) return { task: "", overrides, context, error: errors.missingImplementer }; if (!isAgentType(value)) return { task: "", overrides, context, error: formatMessage(errors.unknownOption, { option: `${current} ${value}` }) }; overrides.roles = { ...(overrides.roles ?? {}), implementer: createAgentConfig(value) }; i += 1; continue; }
    if (current === "--implementer-model") { const value = args[i + 1]; if (!value) return { task: "", overrides, context, error: errors.missingImplementerModel }; overrides.roles = { ...(overrides.roles ?? {}), implementer: { ...(overrides.roles?.implementer ?? {}), model: value } }; i += 1; continue; }
    if (current.startsWith("--")) return { task: "", overrides, context, scopePaths, strictScope, error: formatMessage(errors.unknownOption, { option: current }) };
    taskParts.push(current);
  }
  if (parallel && !structured) return { task: "", overrides, context, scopePaths, strictScope, error: errors.parallelRequiresStructured };
  const parsed: ParsedRunArgs = { task: taskParts.join(" ").trim(), overrides, review, autoFix, dryRun, verbose, context, scopePaths, strictScope, structured, parallel };
  if (concurrency !== undefined) parsed.concurrency = concurrency;
  if (template !== undefined) parsed.template = template;
  return parsed;
}
function parseRunIdArgs(args: string[], allowFeedback: boolean, allowScope = false, allowVerbose = false, allowParallel = false, allowSkipTypecheck = false): ParsedRunIdArgs {
  const errors = getConfig().messages.cli.errors;
  let runId = ""; let feedback: string | undefined; let strictScope = false; let verbose = false; let parallel = false; let concurrency: number | undefined; let skipTypecheck = false; const scopePaths: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const current = args[i];
    if (!current) continue;
    if (current === "--feedback" && allowFeedback) { const value = args[i + 1]; if (!value) return { runId: "", error: errors.missingFeedback }; feedback = value; i += 1; continue; }
    if (current === "--strict-scope" && allowScope) { strictScope = true; continue; }
    if (current === "--verbose" && allowVerbose) { verbose = true; continue; }
    if (current === "--skip-typecheck" && allowSkipTypecheck) { skipTypecheck = true; continue; }
    if (current === "--parallel" && allowParallel) { parallel = true; continue; }
    if (current === "--concurrency" && allowParallel) {
      const value = args[i + 1];
      const parsed = value ? Number(value) : NaN;
      if (!value || !Number.isInteger(parsed) || parsed <= 0) return { runId: "", scopePaths, strictScope, verbose, error: formatMessage(errors.invalidConcurrency, { value: value ?? "" }) };
      concurrency = parsed;
      i += 1;
      continue;
    }
    if (current === "--scope" && allowScope) {
      const value = args[i + 1];
      if (!value) return { runId: "", scopePaths, strictScope, verbose, error: errors.missingScope };
      scopePaths.push(value);
      i += 1;
      continue;
    }
    if (current.startsWith("--")) {
      return { runId: "", error: formatMessage(errors.unknownOption, { option: current }) };
    }
    if (runId !== "") {
      return { runId: "", error: formatMessage(errors.unknownOption, { option: current }) };
    }
    runId = current;
  }
  if (runId === "") return { runId: "", error: errors.missingRunId };
  const parsed: ParsedRunIdArgs = { runId };
  if (feedback !== undefined) parsed.feedback = feedback;
  if (allowVerbose) parsed.verbose = verbose;
  if (allowParallel) {
    parsed.parallel = parallel;
    if (concurrency !== undefined) parsed.concurrency = concurrency;
  }
  if (allowSkipTypecheck) parsed.skipTypecheck = skipTypecheck;
  if (allowScope) {
    parsed.scopePaths = scopePaths;
    parsed.strictScope = strictScope;
  }
  return parsed;
}
function usageText(): string {
  const usage = getConfig().messages.cli.usage;
  return [usage.header, "", "Commands:", `  ${usage.commands.run}`, `  ${usage.commands.plan}`, `  ${usage.commands.implement}`, `  ${usage.commands.replan}`, `  ${usage.commands.history}`, `  ${usage.commands.show}`, `  ${usage.commands.retry}`, `  ${usage.commands.resume}`, `  ${usage.commands.diff}`, `  ${usage.commands.batch}`, `  ${usage.commands.rollback}`, `  ${usage.commands.interactive}`, `  ${usage.commands.help}`, `  ${usage.commands.version}`, "", usage.options.header, `  ${usage.options.tools}`, `  ${usage.options.planner}`, `  ${usage.options.implementer}`, `  ${usage.options.plannerModel}`, `  ${usage.options.implementerModel}`, `  ${usage.options.structured}`, `  ${usage.options.parallel}`, `  ${usage.options.concurrency}`, `  ${usage.options.verbose}`, `  ${usage.options.skipTypecheck}`, `  ${usage.options.scope}`, `  ${usage.options.strictScope}`].join("\n");
}
function formatDate(value: string): string { const date = new Date(value); if (Number.isNaN(date.getTime())) return value; const pad = (num: number) => String(num).padStart(2, "0"); return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`; }
function formatHistory(runs: RunEntry[]): string { if (runs.length === 0) return "Keine Runs.\n"; const header = "Run-ID              | Task                    | Status  | Datum", separator = "--------------------|-------------------------|---------|-------------------", lines = runs.map((run) => `${run.runId.padEnd(20)} | ${run.task.slice(0, 25).padEnd(25)} | ${run.status.padEnd(7)} | ${formatDate(run.startedAt).padEnd(19)}`); return [header, separator, ...lines, ""].join("\n"); }
async function confirm(question: string): Promise<boolean> { const rl = createInterface({ input: stdin, output: stdout }); const answer = await rl.question(question); rl.close(); const normalized = answer.trim().toLowerCase(); return normalized === "y" || normalized === "yes"; }
export async function runCli(args: string[]): Promise<CliResult> {
  const [command, ...rest] = args;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    return { code: 0, stdout: `${usageText()}\n`, stderr: "" };
  }
  if (command === "version" || command === "--version" || command === "-v") {
    return { code: 0, stdout: `${VERSION}\n`, stderr: "" };
  }
  if (command === "interactive") {
    const { runTui } = await import("./tui.js");
    const result = await runTui();
    return { code: result.code, stdout: "", stderr: "" };
  }
  if (command === "run" || command === "plan") {
    const cliErrors = getConfig().messages.cli.errors, cliSuccess = getConfig().messages.cli.success;
    const parsed = parseRunArgs(rest);
    if (parsed.error) return { code: 1, stdout: "", stderr: `${parsed.error}\n` };
    const task = parsed.task;
    if (task === "") return { code: 1, stdout: "", stderr: `${cliErrors.missingTask}\n` };
    const config = mergeConfig(parsed.overrides);
    let template: ReturnType<typeof loadTemplate> | undefined;
    if (parsed.template) {
      try { template = loadTemplate(parsed.template); } catch (error) {
        const message = error instanceof Error ? error.message : "Template konnte nicht geladen werden.";
        return { code: 1, stdout: "", stderr: `${message}\n` };
      }
    }
    const pipelineResult =
      command === "run"
        ? await runPipeline(
            task,
            process.cwd(),
            config,
            writeStderrLine,
            { review: Boolean(parsed.review || parsed.autoFix), autoFix: Boolean(parsed.autoFix), dryRun: Boolean(parsed.dryRun), structured: Boolean(parsed.structured), parallel: Boolean(parsed.parallel), ...(parsed.concurrency !== undefined ? { concurrency: parsed.concurrency } : {}), contextPaths: parsed.context, ...(template ? { template } : {}), scopePaths: parsed.scopePaths ?? [], strictScope: parsed.strictScope ?? false, verbose: Boolean(parsed.verbose), outputStream: process.stderr }
          )
        : await (() => {
            const reporter = createCliReporter(parsed.verbose);
            return runPlanPhase({ task, cwd: process.cwd(), config, contextPaths: parsed.context, ...(template ? { template } : {}), ...(parsed.structured ? { structured: true } : {}), ...(parsed.parallel ? { parallel: true } : {}), ...(parsed.dryRun ? { dryRun: true } : {}), reporter, onStatus: writeStderrLine }).finally(() => reporter.dispose());
          })();
    if (!pipelineResult.success) {
      return { code: 1, stdout: "", stderr: `${pipelineResult.error ?? cliErrors.pipelineFailed}\n` };
    }
    if (command === "plan") {
      return { code: 0, stdout: [formatMessage(cliSuccess.planOnly, { runId: pipelineResult.runId }), formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }), ""].join("\n"), stderr: "" };
    }
    return { code: 0, stdout: [cliSuccess.runComplete, formatMessage(cliSuccess.runId, { runId: pipelineResult.runId }), formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }), ""].join("\n"), stderr: "" };
  }
  if (command === "implement") {
    const cliErrors = getConfig().messages.cli.errors, cliSuccess = getConfig().messages.cli.success;
    const parsed = parseRunIdArgs(rest, false, true, true, true);
    if (parsed.error) return { code: 1, stdout: "", stderr: `${parsed.error}\n` };
    const runPaths = resolveRunDir(process.cwd(), parsed.runId);
    if (!existsSync(runPaths.planPath)) return { code: 1, stdout: "", stderr: `${cliErrors.unknownRunId}\n` };
    const config = mergeConfig({});
    const reporter = createCliReporter(parsed.verbose);
    const pipelineResult = await (parsed.parallel ? runParallelImplementPhase({ runId: parsed.runId, cwd: process.cwd(), config, scopePaths: parsed.scopePaths ?? [], strictScope: parsed.strictScope ?? false, ...(parsed.concurrency !== undefined ? { concurrency: parsed.concurrency } : {}), reporter, onStatus: writeStderrLine }) : runImplementPhase({ runId: parsed.runId, cwd: process.cwd(), config, scopePaths: parsed.scopePaths ?? [], strictScope: parsed.strictScope ?? false, reporter, onStatus: writeStderrLine })).finally(() => reporter.dispose());
    if (!pipelineResult.success) {
      return { code: 1, stdout: "", stderr: `${pipelineResult.error ?? cliErrors.pipelineFailed}\n` };
    }
    return { code: 0, stdout: [formatMessage(cliSuccess.implementOnly, { runId: pipelineResult.runId }), formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }), ""].join("\n"), stderr: "" };
  }
  if (command === "replan") {
    const cliErrors = getConfig().messages.cli.errors, cliSuccess = getConfig().messages.cli.success;
    const parsed = parseRunIdArgs(rest, true, false, true);
    if (parsed.error) return { code: 1, stdout: "", stderr: `${parsed.error}\n` };
    const runPaths = resolveRunDir(process.cwd(), parsed.runId);
    if (!existsSync(runPaths.planPath)) return { code: 1, stdout: "", stderr: `${cliErrors.unknownRunId}\n` };
    const config = mergeConfig({});
    const reporter = createCliReporter(parsed.verbose);
    const pipelineResult = await runReplanPhase({ runId: parsed.runId, cwd: process.cwd(), config, ...(parsed.feedback ? { feedback: parsed.feedback } : {}), reporter, onStatus: writeStderrLine }).finally(() => reporter.dispose());
    if (!pipelineResult.success) {
      return { code: 1, stdout: "", stderr: `${pipelineResult.error ?? cliErrors.pipelineFailed}\n` };
    }
    return { code: 0, stdout: [formatMessage(cliSuccess.replanStarted, { runId: pipelineResult.runId }), formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }), ""].join("\n"), stderr: "" };
  }
  if (command === "history") {
    const cliErrors = getConfig().messages.cli.errors;
    let limit = 20;
    for (let i = 0; i < rest.length; i += 1) {
      const current = rest[i];
      if (!current) continue;
      if (current === "--limit") {
        const value = rest[i + 1];
        const parsed = value ? Number(value) : NaN;
        if (!value || Number.isNaN(parsed) || parsed <= 0) {
          return { code: 1, stdout: "", stderr: `${formatMessage(cliErrors.unknownOption, { option: current })}\n` };
        }
        limit = Math.floor(parsed);
        i += 1;
        continue;
      }
      return { code: 1, stdout: "", stderr: `${formatMessage(cliErrors.unknownOption, { option: current })}\n` };
    }
    const runs = loadManifest().runs.slice().sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, limit);
    return { code: 0, stdout: formatHistory(runs), stderr: "" };
  }
  if (command === "show") {
    const cliErrors = getConfig().messages.cli.errors;
    const parsed = parseRunIdArgs(rest, false);
    if (parsed.error) return { code: 1, stdout: "", stderr: `${parsed.error}\n` };
    const run = getRun(parsed.runId);
    if (!run) return { code: 1, stdout: "", stderr: `${cliErrors.unknownRunId}\n` };
    return { code: 0, stdout: formatRunDetails(run), stderr: "" };
  }
  if (command === "retry") {
    const cliErrors = getConfig().messages.cli.errors, cliSuccess = getConfig().messages.cli.success;
    const parsed = parseRunIdArgs(rest, false);
    if (parsed.error) return { code: 1, stdout: "", stderr: `${parsed.error}\n` };
    const run = getRun(parsed.runId);
    if (!run) return { code: 1, stdout: "", stderr: `${cliErrors.unknownRunId}\n` };
    const config = loadRunConfig(process.cwd(), parsed.runId);
    const pipelineResult = await runPipeline(run.task, process.cwd(), config, writeStderrLine, { outputStream: process.stderr });
    if (!pipelineResult.success) {
      return { code: 1, stdout: "", stderr: `${pipelineResult.error ?? cliErrors.pipelineFailed}\n` };
    }
    return { code: 0, stdout: [cliSuccess.runComplete, formatMessage(cliSuccess.runId, { runId: pipelineResult.runId }), formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }), ""].join("\n"), stderr: "" };
  }
  if (command === "resume") {
    const cliErrors = getConfig().messages.cli.errors, cliSuccess = getConfig().messages.cli.success;
    const parsed = parseRunIdArgs(rest, false, false, true, true, true);
    if (parsed.error) return { code: 1, stdout: "", stderr: `${parsed.error}\n` };
    const runPaths = resolveRunDir(process.cwd(), parsed.runId);
    if (!existsSync(runPaths.planPath)) return { code: 1, stdout: "", stderr: `${cliErrors.unknownRunId}\n` };
    const reporter = createCliReporter(parsed.verbose); const pipelineResult = await runResumePhase({ runId: parsed.runId, cwd: process.cwd(), config: loadRunConfig(process.cwd(), parsed.runId), ...(parsed.concurrency !== undefined ? { concurrency: parsed.concurrency } : {}), ...(parsed.skipTypecheck ? { skipTypecheck: true } : {}), reporter, onStatus: writeStderrLine }).finally(() => reporter.dispose());
    if (!pipelineResult.success) return { code: 1, stdout: "", stderr: `${pipelineResult.error ?? cliErrors.pipelineFailed}\n` };
    const state = readParallelState(runPaths); const successful = state?.tasks.filter((task) => task.status === "success").length ?? 0; const total = state?.tasks.length ?? 0;
    return { code: 0, stdout: [formatMessage(cliSuccess.resumeComplete, { runId: pipelineResult.runId }), total > 0 ? `${successful}/${total} Tasks erfolgreich.` : "", formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }), ""].join("\n"), stderr: "" };
  }
  if (command === "diff") {
    const cliErrors = getConfig().messages.cli.errors;
    const parsed = parseRunIdArgs(rest, false);
    if (parsed.error) return { code: 1, stdout: "", stderr: `${parsed.error}\n` };
    const run = getRun(parsed.runId);
    if (!run) return { code: 1, stdout: "", stderr: `${cliErrors.unknownRunId}\n` };
    if (!run.gitCommitBefore) {
      return { code: 1, stdout: "", stderr: "Kein Git-State fuer diesen Run gespeichert.\n" };
    }
    const diffResult = await getRunDiff(run);
    if (diffResult.exitCode !== 0) {
      return { code: 1, stdout: "", stderr: `${diffResult.stderr || cliErrors.pipelineFailed}\n` };
    }
    return { code: 0, stdout: diffResult.stdout, stderr: "" };
  }
  if (command === "rollback") {
    const cliErrors = getConfig().messages.cli.errors;
    let runId = ""; let force = false;
    for (let i = 0; i < rest.length; i += 1) {
      const current = rest[i];
      if (!current) continue;
      if (current === "--force") { force = true; continue; }
      if (current.startsWith("--")) return { code: 1, stdout: "", stderr: `${formatMessage(cliErrors.unknownOption, { option: current })}\n` };
      if (runId !== "") return { code: 1, stdout: "", stderr: `${formatMessage(cliErrors.unknownOption, { option: current })}\n` };
      runId = current;
    }
    if (runId === "") return { code: 1, stdout: "", stderr: `${cliErrors.missingRunId}\n` };
    const run = getRun(runId);
    if (!run) return { code: 1, stdout: "", stderr: `${cliErrors.unknownRunId}\n` };
    if (!run.gitCommitBefore) return { code: 1, stdout: "", stderr: "Kein Git-State fuer diesen Run gespeichert.\n" };
    const dirty = await hasUncommittedChanges();
    if (dirty) process.stderr.write("Warnung: Uncommitted changes vorhanden.\n");
    if (!force) {
      const ok = await confirm(`Rollback zu Commit ${run.gitCommitBefore}. Fortfahren? (y/N) `);
      if (!ok) return { code: 1, stdout: "", stderr: "Rollback abgebrochen.\n" };
    }
    const resetResult = await resetToCommit(run.gitCommitBefore);
    if (resetResult.exitCode !== 0) {
      return { code: 1, stdout: "", stderr: `${resetResult.stderr || cliErrors.pipelineFailed}\n` };
    }
    return { code: 0, stdout: `Rollback zu ${run.gitCommitBefore} abgeschlossen.\n`, stderr: "" };
  }
  if (command === "batch") {
    const cliErrors = getConfig().messages.cli.errors;
    const configPath = rest[0];
    if (!configPath) return { code: 1, stdout: "", stderr: `${cliErrors.missingBatchConfig}\n` };
    const result = await runBatch(configPath);
    const summary = `Batch abgeschlossen: ${result.successful}/${result.total} erfolgreich, ${result.failed} fehlgeschlagen`;
    const lines = result.results.map((entry) => `${entry.status} | ${entry.runId} | ${entry.task}`);
    const output = [summary, ...lines, ""].join("\n");
    return { code: result.failed > 0 ? 1 : 0, stdout: output, stderr: "" };
  }
  return { code: 1, stdout: "", stderr: `${formatMessage(getConfig().messages.cli.errors.unknownCommand, { command })}\n` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const main = async (): Promise<void> => { const args = process.argv.slice(2); const result = args.length === 0 ? await import("./tui.js").then(async ({ runTui }) => ({ ...(await runTui()), stdout: "", stderr: "" })) : await runCli(args); if (result.stdout) process.stdout.write(result.stdout); if (result.stderr) process.stderr.write(result.stderr); process.exitCode = result.code; };
  main().catch((error) => { const message = error instanceof Error ? error.message : "Unknown error"; process.stderr.write(`Unexpected error: ${message}\n`); process.exitCode = 1; });
}
