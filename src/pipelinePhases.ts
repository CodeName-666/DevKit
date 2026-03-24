import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { createAgent } from "./agents/index.js";
import { getConfig, renderConfigTemplate } from "./config/loader.js";
import { resolveContext, type ContextFile } from "./defaults.js";
import { createRunDir, formatTimestampId, resolveRunDir } from "./runDir.js";
import { extractChangedFiles, findScopeViolations, formatScopeViolation, parseStructuredRefinement, renderStructuredPlanMarkdown, readGitStatusSnapshot, type StructuredTask } from "./scheduler.js";
type RoleConfig = ReturnType<typeof getConfig>["defaults"]["roles"];
type PipelineConfig = { roles: RoleConfig };
type PlanTemplate = { name: string; sections: string[]; criteria: string[] };
type StepResult = { exitCode: number; stdout: string; stderr: string };
type ProgressReporter = { startPhase: (label: string) => void; endPhase: () => void; onAgentOutput: (event: { agent: string; stream: "stdout" | "stderr"; line: string }) => void; startWave?: (index: number, total: number) => void; finishParallelTask?: (event: { taskId: string; file: string; status: "success" | "error" | "skipped"; durationMs?: number; details?: string }) => void; finishWave?: (event: { index: number; total: number; status: "success" | "partial" | "error"; details?: string }) => void; dispose: () => void };
export type PipelineResult = { success: boolean; status?: "success" | "partial" | "error"; runId: string; planPath: string; refinementPath?: string; error?: string };
export type PlanResult = PipelineResult;
export type ImplementResult = PipelineResult & { changedFiles?: string[]; scopeViolations?: string[] };
export type ReplanResult = PipelineResult;
export type PlanOptions = { task: string; cwd: string; config?: PipelineConfig | undefined; contextPaths?: string[] | undefined; template?: PlanTemplate | undefined; structured?: boolean | undefined; parallel?: boolean | undefined; dryRun?: boolean | undefined; onStatus?: ((msg: string) => void) | undefined; reporter?: ProgressReporter | undefined };
export type ImplementOptions = { runId: string; cwd: string; config?: PipelineConfig | undefined; scopePaths?: string[] | undefined; strictScope?: boolean | undefined; onStatus?: ((msg: string) => void) | undefined; reporter?: ProgressReporter | undefined };
export type ReplanOptions = { runId: string; cwd: string; config?: PipelineConfig | undefined; feedback?: string | undefined; onStatus?: ((msg: string) => void) | undefined; reporter?: ProgressReporter | undefined };
export type ReviewResult = { success: boolean; passed: boolean; criteria: Array<{ name: string; status: "pass" | "fail"; details: string }> };
export type ReviewOptions = { runId: string; cwd: string; config?: PipelineConfig | undefined; criteria?: string[] | undefined; onStatus?: ((msg: string) => void) | undefined; reporter?: ProgressReporter | undefined };
export type CliRuntime = "native" | "windows-cmd";
function resolveCliRuntime(): CliRuntime {
  return process.platform === "win32" || (process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME)) ? "windows-cmd" : "native";
}

function adaptPathForRuntime(filePath: string, runtime: CliRuntime): string {
  if (runtime !== "windows-cmd") return filePath;
  if (/^[A-Za-z]:[\\/]/.test(filePath)) return filePath;
  const mappedPath = /^\/mnt\/([A-Za-z])\/(.*)$/.exec(filePath);
  if (!mappedPath) return filePath;
  const [, drive, rest] = mappedPath;
  if (!drive || rest === undefined) return filePath;
  return `${drive.toUpperCase()}:\\${rest.replace(/\//g, "\\")}`;
}
function formatStepError(agent: string, result: StepResult): string {
  const errors = getConfig().messages.pipeline.errors;
  const details = result.stderr.trim() || result.stdout.trim() || errors.noOutput;
  return renderConfigTemplate(errors.stepFailed, { agent, exitCode: result.exitCode, details });
}

function formatDuration(ms: number): string { return `${Math.max(1, Math.round(ms / 1000))}s`; }

function firstStatusLine(result: StepResult): string {
  const noOutput = getConfig().messages.pipeline.errors.noOutput;
  const content = result.stderr.trim() || result.stdout.trim();
  if (content === "") return noOutput;
  const firstLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== "");
  return (firstLine ?? noOutput).slice(0, 240);
}
function emitLiveAgentOutput(agent: string, stream: "stdout" | "stderr", chunk: string, onStatus?: (msg: string) => void, reporter?: ProgressReporter): void {
  if (!onStatus && !reporter) return;
  chunk.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "").forEach((line) => reporter ? reporter.onAgentOutput({ agent, stream, line }) : onStatus?.(`[${agent} ${stream}] ${line}`));
}

export function extractJsonPayload(raw: string): string {
  let text = raw.trim();
  try {
    const wrapper = JSON.parse(text) as Record<string, unknown>;
    if (wrapper.type === "result") {
      if (typeof wrapper.result === "string") {
        text = wrapper.result;
      } else {
        const subtype = typeof wrapper.subtype === "string" ? wrapper.subtype : "unknown";
        throw new Error(`Claude CLI lieferte kein Ergebnis (subtype: ${subtype}, turns: ${wrapper.num_turns ?? "?"})`);
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Claude CLI")) throw error;
    /* not a wrapper – use raw text */
  }
  const fenceMatch = /```(?:json)?\s*\n([\s\S]*?)```/.exec(text);
  if (fenceMatch?.[1]) text = fenceMatch[1].trim();
  try { JSON.parse(text); return text; } catch { /* not valid yet – try to extract */ }
  const braceMatch = /(\{[\s\S]*\})/.exec(text);
  if (braceMatch?.[1]) {
    try { JSON.parse(braceMatch[1]); return braceMatch[1].trim(); } catch { /* fallthrough */ }
  }
  return text;
}

export function buildPlanPrompt(task: string, planPath: string, sections?: string[], contextFiles?: ContextFile[]): string { const planConfig = getConfig().prompts.plan; const resolvedSections = sections ?? planConfig.defaultSections ?? []; const files = contextFiles ?? []; return renderConfigTemplate(planConfig.template, { task, planPath, sections: resolvedSections, hasContext: files.length > 0, contextFiles: files }); }
export function buildStructuredPlanPrompt(task: string, refinementPath: string, contextFiles?: ContextFile[], parallel?: boolean): string { const files = contextFiles ?? []; return renderConfigTemplate(getConfig().prompts.refine.template, { task, refinementPath, parallel: Boolean(parallel), hasParallel: Boolean(parallel), hasContext: files.length > 0, contextFiles: files }); }
export function buildImplPrompt(planPath: string, scopePaths?: string[], refinementPath?: string): string { const scopes = scopePaths ?? []; return renderConfigTemplate(getConfig().prompts.impl.template, { planPath, hasScope: scopes.length > 0, scopePaths: scopes, hasRefinement: Boolean(refinementPath), refinementPath }); }
export function buildTaskImplPrompt(planPath: string, refinementPath: string, task: StructuredTask, extraContext?: string): string { const contract = task.interface_contract; return renderConfigTemplate(getConfig().prompts.taskImpl.template, { planPath, refinementPath, taskId: task.id, taskFile: task.file, taskAction: task.action, taskDescription: task.description, hasExports: Boolean(contract && contract.exports.length > 0), taskExports: contract?.exports ?? [], hasImports: Boolean(contract && contract.imports.length > 0), taskImports: contract?.imports ?? [], hasExtraContext: Boolean(extraContext && extraContext.trim() !== ""), extraContext: extraContext ?? "" }); }
export function buildReviewPrompt(planPath: string, diffOutput: string, criteria: string[]): string { return renderConfigTemplate(getConfig().prompts.review.template, { planPath, diffOutput, criteria }); }
function emitDryRun(prompt: string, config: PipelineConfig, command: string): void { process.stdout.write("=== PLANNER PROMPT ===\n"); process.stdout.write(`${prompt}\n`); process.stdout.write("=== CONFIG ===\n"); process.stdout.write(`${JSON.stringify(config, null, 2)}\n`); process.stdout.write("=== AGENT COMMAND ===\n"); process.stdout.write(`${command}\n`); }

function parseReviewOutput(output: string, criteria: string[]): { passed: boolean; criteria: ReviewResult["criteria"] } {
  const statusMatch = /status:\s*(pass|fail)/i.exec(output);
  const passed = statusMatch?.[1]?.toLowerCase() === "pass";
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return { passed, criteria: criteria.map((criterion) => { const line = lines.find((entry) => entry.toLowerCase().includes(criterion.toLowerCase())); const status = line && /fail/i.test(line) ? "fail" : line && /pass/i.test(line) ? "pass" : passed ? "pass" : "fail"; return { name: criterion, status, details: line ?? "" }; }) };
}
export async function runPlanPhase(options: PlanOptions): Promise<PlanResult> {
  const { status, errors } = getConfig().messages.pipeline;
  const resolvedConfig = options.config ?? { roles: getConfig().defaults.roles };
  const runDir = options.dryRun ? resolveRunDir(options.cwd, formatTimestampId()) : createRunDir(options.cwd);
  const resultPaths = options.structured ? { refinementPath: runDir.refinementPath } : {};
  options.onStatus?.(renderConfigTemplate(status.runStarted, { runId: runDir.id }));
  try {
    const planner = createAgent(resolvedConfig.roles.planner);
    const plannerRuntime = resolveCliRuntime();
    const plannerPlanPath = adaptPathForRuntime(runDir.planPath, plannerRuntime);
    const contextFiles = options.contextPaths?.length ? resolveContext(options.contextPaths, options.cwd) : [];
    const sections = options.template?.sections;
    const plannerRefinementPath = adaptPathForRuntime(runDir.refinementPath, plannerRuntime);
    const planPrompt = options.structured ? buildStructuredPlanPrompt(options.task, plannerRefinementPath, contextFiles, options.parallel) : buildPlanPrompt(options.task, plannerPlanPath, sections, contextFiles);
    if (options.dryRun) {
      const command = plannerRuntime === "windows-cmd" ? `cmd.exe /d /s /c ${planner.getCommandString()}` : planner.getCommandString();
      emitDryRun(planPrompt, resolvedConfig, command);
      return { success: true, runId: runDir.id, planPath: runDir.planPath, ...resultPaths };
    }
    writeFileSync(runDir.configPath, JSON.stringify(resolvedConfig, null, 2), "utf8");
    options.onStatus?.(renderConfigTemplate(status.step1, { agent: planner.type }));
    const plannerStart = Date.now();
    options.reporter?.startPhase("Planer");
    const plannerResult = await planner.run({
      cwd: options.cwd,
      input: planPrompt,
      runtime: plannerRuntime,
      onStdoutChunk: (chunk) => emitLiveAgentOutput(planner.type, "stdout", chunk, options.onStatus, options.reporter),
      onStderrChunk: (chunk) => emitLiveAgentOutput(planner.type, "stderr", chunk, options.onStatus, options.reporter)
    }).finally(() => options.reporter?.endPhase());
    const plannerDuration = formatDuration(Date.now() - plannerStart);
    writeFileSync(runDir.plannerStdoutPath, plannerResult.stdout, "utf8");
    writeFileSync(runDir.plannerStderrPath, plannerResult.stderr, "utf8");
    if (plannerResult.exitCode !== 0) {
      options.onStatus?.(renderConfigTemplate(errors.plannerFailedStatus, { agent: planner.type, duration: plannerDuration, exitCode: plannerResult.exitCode, details: firstStatusLine(plannerResult) }));
      return { success: false, runId: runDir.id, planPath: runDir.planPath, error: formatStepError(planner.type, plannerResult), ...resultPaths };
    }
    if (options.structured) {
      try {
        if (!existsSync(runDir.refinementPath)) {
          // Fallback: Agent hat die Datei nicht geschrieben — stdout parsen
          const refinement = parseStructuredRefinement(extractJsonPayload(plannerResult.stdout));
          writeFileSync(runDir.refinementPath, JSON.stringify(refinement, null, 2), "utf8");
        } else {
          // Primaerer Pfad: Agent hat refinement.json direkt geschrieben — validieren
          parseStructuredRefinement(readFileSync(runDir.refinementPath, "utf8"));
        }
        const refinement = parseStructuredRefinement(readFileSync(runDir.refinementPath, "utf8"));
        writeFileSync(runDir.refinementPath, JSON.stringify(refinement, null, 2), "utf8");
        writeFileSync(runDir.planPath, renderStructuredPlanMarkdown(refinement), "utf8");
        options.onStatus?.(renderConfigTemplate(status.plannerComplete, { agent: planner.type, duration: plannerDuration }));
        return { success: true, runId: runDir.id, planPath: runDir.planPath, refinementPath: runDir.refinementPath };
      } catch (error) {
        const message = error instanceof Error ? `Ungueltiges refinement.json: ${error.message}` : "Ungueltiges refinement.json.";
        options.onStatus?.(renderConfigTemplate(errors.pipelineAbortedStatus, { message }));
        return { success: false, runId: runDir.id, planPath: runDir.planPath, error: renderConfigTemplate(errors.pipelineAborted, { message }), ...resultPaths };
      }
    }
    if (!existsSync(runDir.planPath)) {
      options.onStatus?.(renderConfigTemplate(errors.noPlanCreatedStatus, { agent: planner.type, duration: plannerDuration }));
      const summary = firstStatusLine({ exitCode: 0, stdout: plannerResult.stdout, stderr: "" });
      const details = summary === "" ? "" : ` ${planner.type}-Ausgabe: ${summary}`;
      return { success: false, runId: runDir.id, planPath: runDir.planPath, error: renderConfigTemplate(errors.noPlanCreated, { agent: planner.type, planPath: runDir.planPath, plannerStdoutPath: runDir.plannerStdoutPath, plannerStderrPath: runDir.plannerStderrPath, details }), ...resultPaths };
    }
    options.onStatus?.(renderConfigTemplate(status.plannerComplete, { agent: planner.type, duration: plannerDuration }));
    return { success: true, runId: runDir.id, planPath: runDir.planPath, ...resultPaths };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unbekannter Fehler";
    options.onStatus?.(renderConfigTemplate(errors.pipelineAbortedStatus, { message }));
    return { success: false, runId: runDir.id, planPath: runDir.planPath, error: renderConfigTemplate(errors.pipelineAborted, { message }), ...resultPaths };
  }
}

export async function runImplementPhase(options: ImplementOptions): Promise<ImplementResult> {
  const { status, errors } = getConfig().messages.pipeline;
  const resolvedConfig = options.config ?? { roles: getConfig().defaults.roles };
  const runDir = resolveRunDir(options.cwd, options.runId);
  const refinementPath = existsSync(runDir.refinementPath) ? runDir.refinementPath : undefined;
  const resultPaths = refinementPath ? { refinementPath } : {};
  if (!existsSync(runDir.planPath)) {
    return { success: false, runId: runDir.id, planPath: runDir.planPath, error: renderConfigTemplate(errors.noPlanCreated, { agent: resolvedConfig.roles.planner.type, planPath: runDir.planPath, plannerStdoutPath: runDir.plannerStdoutPath, plannerStderrPath: runDir.plannerStderrPath, details: "" }), ...resultPaths };
  }
  try {
    if (!existsSync(runDir.configPath)) {
      writeFileSync(runDir.configPath, JSON.stringify(resolvedConfig, null, 2), "utf8");
    }
    const implementer = createAgent(resolvedConfig.roles.implementer);
    const implementerRuntime = resolveCliRuntime();
    const implementerPlanPath = adaptPathForRuntime(runDir.planPath, implementerRuntime);
    const implementerRefinementPath = refinementPath ? adaptPathForRuntime(refinementPath, implementerRuntime) : undefined;
    const implPrompt = buildImplPrompt(implementerPlanPath, options.scopePaths, implementerRefinementPath);
    options.onStatus?.(renderConfigTemplate(status.step2, { agent: implementer.type }));
    const gitStatusBefore = await readGitStatusSnapshot(options.cwd);
    const implementerStart = Date.now();
    options.reporter?.startPhase("Implementer");
    const implementerResult = await implementer.run({
      cwd: options.cwd,
      input: implPrompt,
      runtime: implementerRuntime,
      onStdoutChunk: (chunk) => emitLiveAgentOutput(implementer.type, "stdout", chunk, options.onStatus, options.reporter),
      onStderrChunk: (chunk) => emitLiveAgentOutput(implementer.type, "stderr", chunk, options.onStatus, options.reporter)
    }).finally(() => options.reporter?.endPhase());
    const implementerDuration = formatDuration(Date.now() - implementerStart);
    writeFileSync(runDir.implementerStdoutPath, implementerResult.stdout, "utf8");
    writeFileSync(runDir.implementerStderrPath, implementerResult.stderr, "utf8");
    if (implementerResult.exitCode !== 0) {
      options.onStatus?.(renderConfigTemplate(errors.implementerFailedStatus, { agent: implementer.type, duration: implementerDuration, exitCode: implementerResult.exitCode, details: firstStatusLine(implementerResult) }));
      return { success: false, runId: runDir.id, planPath: runDir.planPath, error: renderConfigTemplate(errors.implementerFailed, { agent: implementer.type, exitCode: implementerResult.exitCode, details: firstStatusLine(implementerResult), implementerStdoutPath: runDir.implementerStdoutPath, implementerStderrPath: runDir.implementerStderrPath }), ...resultPaths };
    }
    const gitStatusAfter = await readGitStatusSnapshot(options.cwd);
    if (gitStatusBefore !== null && gitStatusAfter !== null && gitStatusBefore === gitStatusAfter) {
      options.onStatus?.(renderConfigTemplate(status.implementerNoChanges, { agent: implementer.type, duration: implementerDuration }));
      return { success: false, runId: runDir.id, planPath: runDir.planPath, error: renderConfigTemplate(errors.implementerNoChanges, { agent: implementer.type, implementerStdoutPath: runDir.implementerStdoutPath, implementerStderrPath: runDir.implementerStderrPath }), ...resultPaths };
    }
    const beforeFiles = new Set(extractChangedFiles(gitStatusBefore));
    const changedFiles = extractChangedFiles(gitStatusAfter).filter((file) => !beforeFiles.has(file));
    const scopeViolations = findScopeViolations(changedFiles, options.scopePaths ?? [], options.cwd);
    if (scopeViolations.length > 0) {
      const message = formatScopeViolation(scopeViolations);
      options.onStatus?.(`[devkit] ${message}`);
      if (options.strictScope) {
        return { success: false, runId: runDir.id, planPath: runDir.planPath, changedFiles, scopeViolations, error: message, ...resultPaths };
      }
    }
    options.onStatus?.(renderConfigTemplate(status.implementerComplete, { agent: implementer.type, duration: implementerDuration }));
    return { success: true, runId: runDir.id, planPath: runDir.planPath, changedFiles, ...(scopeViolations.length > 0 ? { scopeViolations } : {}), ...resultPaths };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unbekannter Fehler";
    options.onStatus?.(renderConfigTemplate(errors.pipelineAbortedStatus, { message }));
    return { success: false, runId: runDir.id, planPath: runDir.planPath, error: renderConfigTemplate(errors.pipelineAborted, { message }), ...resultPaths };
  }
}

export async function runReplanPhase(options: ReplanOptions): Promise<ReplanResult> {
  const { status, errors } = getConfig().messages.pipeline;
  const resolvedConfig = options.config ?? { roles: getConfig().defaults.roles };
  const runDir = resolveRunDir(options.cwd, options.runId);
  if (!existsSync(runDir.planPath)) {
    return { success: false, runId: runDir.id, planPath: runDir.planPath, error: renderConfigTemplate(errors.noPlanCreated, { agent: resolvedConfig.roles.planner.type, planPath: runDir.planPath, plannerStdoutPath: runDir.plannerStdoutPath, plannerStderrPath: runDir.plannerStderrPath, details: "" }) };
  }
  try {
    const existingPlan = readFileSync(runDir.planPath, "utf8");
    if (!existsSync(runDir.configPath)) {
      writeFileSync(runDir.configPath, JSON.stringify(resolvedConfig, null, 2), "utf8");
    }
    const planner = createAgent(resolvedConfig.roles.planner);
    const plannerRuntime = resolveCliRuntime();
    const plannerPlanPath = adaptPathForRuntime(runDir.planPath, plannerRuntime);
    const basePrompt = buildPlanPrompt("Ueberarbeite den bestehenden Plan.", plannerPlanPath);
    const feedbackBlock = options.feedback ? `\n\nFeedback:\n${options.feedback}\n` : "";
    const planPrompt = `${basePrompt}\n\nAktueller Plan:\n${existingPlan}${feedbackBlock}`;
    options.onStatus?.(renderConfigTemplate(status.step1, { agent: planner.type }));
    const plannerStart = Date.now();
    options.reporter?.startPhase("Planer");
    const plannerResult = await planner.run({
      cwd: options.cwd,
      input: planPrompt,
      runtime: plannerRuntime,
      onStdoutChunk: (chunk) => emitLiveAgentOutput(planner.type, "stdout", chunk, options.onStatus, options.reporter),
      onStderrChunk: (chunk) => emitLiveAgentOutput(planner.type, "stderr", chunk, options.onStatus, options.reporter)
    }).finally(() => options.reporter?.endPhase());
    const plannerDuration = formatDuration(Date.now() - plannerStart);
    writeFileSync(runDir.plannerStdoutPath, plannerResult.stdout, "utf8");
    writeFileSync(runDir.plannerStderrPath, plannerResult.stderr, "utf8");
    if (plannerResult.exitCode !== 0) {
      options.onStatus?.(renderConfigTemplate(errors.plannerFailedStatus, { agent: planner.type, duration: plannerDuration, exitCode: plannerResult.exitCode, details: firstStatusLine(plannerResult) }));
      return { success: false, runId: runDir.id, planPath: runDir.planPath, error: formatStepError(planner.type, plannerResult) };
    }
    if (!existsSync(runDir.planPath)) {
      options.onStatus?.(renderConfigTemplate(errors.noPlanCreatedStatus, { agent: planner.type, duration: plannerDuration }));
      const summary = firstStatusLine({ exitCode: 0, stdout: plannerResult.stdout, stderr: "" });
      const details = summary === "" ? "" : ` ${planner.type}-Ausgabe: ${summary}`;
      return { success: false, runId: runDir.id, planPath: runDir.planPath, error: renderConfigTemplate(errors.noPlanCreated, { agent: planner.type, planPath: runDir.planPath, plannerStdoutPath: runDir.plannerStdoutPath, plannerStderrPath: runDir.plannerStderrPath, details }) };
    }
    options.onStatus?.(renderConfigTemplate(status.plannerComplete, { agent: planner.type, duration: plannerDuration }));
    return { success: true, runId: runDir.id, planPath: runDir.planPath };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unbekannter Fehler";
    options.onStatus?.(renderConfigTemplate(errors.pipelineAbortedStatus, { message }));
    return { success: false, runId: runDir.id, planPath: runDir.planPath, error: renderConfigTemplate(errors.pipelineAborted, { message }) };
  }
}
export async function runReviewPhase(options: ReviewOptions): Promise<ReviewResult> {
  const resolvedConfig = options.config ?? { roles: getConfig().defaults.roles };
  const runDir = resolveRunDir(options.cwd, options.runId);
  if (!existsSync(runDir.planPath)) return { success: false, passed: false, criteria: [] };
  const { runSubprocess } = await import("./subprocess.js");
  const diffResult = await runSubprocess({ command: "git", args: ["diff"], cwd: options.cwd });
  const diffOutput = diffResult.exitCode === 0 ? diffResult.stdout : diffResult.stderr;
  const criteria = options.criteria ?? [];
  const reviewer = createAgent(resolvedConfig.roles.reviewer);
  const reviewRuntime = resolveCliRuntime();
  const reviewPlanPath = adaptPathForRuntime(runDir.planPath, reviewRuntime);
  const reviewPrompt = buildReviewPrompt(reviewPlanPath, diffOutput, criteria);
  options.reporter?.startPhase("Reviewer");
  const reviewResult = await reviewer.run({ cwd: options.cwd, input: reviewPrompt, runtime: reviewRuntime, onStdoutChunk: (chunk) => emitLiveAgentOutput(reviewer.type, "stdout", chunk, options.onStatus, options.reporter), onStderrChunk: (chunk) => emitLiveAgentOutput(reviewer.type, "stderr", chunk, options.onStatus, options.reporter) }).finally(() => options.reporter?.endPhase());
  if (reviewResult.exitCode !== 0) {
    options.onStatus?.(formatStepError(reviewer.type, reviewResult));
    return { success: false, passed: false, criteria: [] };
  }
  const parsed = parseReviewOutput(`${reviewResult.stdout}\n${reviewResult.stderr}`, criteria);
  return { success: true, passed: parsed.passed, criteria: parsed.criteria };
}
