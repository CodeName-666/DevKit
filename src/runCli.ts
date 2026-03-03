import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { getConfig, renderConfigTemplate } from "./config/loader.js";
import { createAgentConfig, mergeConfig, type PipelineConfigOverrides } from "./defaults.js";
import { runImplementPhase, runPipeline, runPlanPhase, runReplanPhase } from "./pipeline.js";
import { resolveRunDir } from "./runDir.js";

export type CliResult = { code: number; stdout: string; stderr: string };
type ParsedRunArgs = { task: string; overrides: PipelineConfigOverrides; review?: boolean; autoFix?: boolean; error?: string };
type ParsedRunIdArgs = { runId: string; feedback?: string; error?: string };

const require = createRequire(import.meta.url);
const { version: VERSION } = require("../package.json") as { version: string };

const formatMessage = (template: string, values: Record<string, unknown> = {}): string =>
  renderConfigTemplate(template, values);
const isAgentType = (value: string): value is "claude" | "codex" =>
  value === "claude" || value === "codex";

function parseRunArgs(args: string[]): ParsedRunArgs {
  const taskParts: string[] = [];
  const overrides: PipelineConfigOverrides = {};
  const errors = getConfig().messages.cli.errors;
  let review = false;
  let autoFix = false;
  for (let i = 0; i < args.length; i += 1) {
    const current = args[i];
    if (!current) continue;
    if (current === "--review") {
      review = true;
      continue;
    }
    if (current === "--auto-fix") {
      autoFix = true;
      continue;
    }
    if (current === "--tools") {
      const value = args[i + 1];
      if (!value) return { task: "", overrides, error: errors.missingTools };
      overrides.roles = { ...(overrides.roles ?? {}), planner: { ...(overrides.roles?.planner ?? {}), allowedTools: value } };
      i += 1;
      continue;
    }
    if (current === "--planner") {
      const value = args[i + 1];
      if (!value) return { task: "", overrides, error: errors.missingPlanner };
      if (!isAgentType(value)) {
        return { task: "", overrides, error: formatMessage(errors.unknownOption, { option: `${current} ${value}` }) };
      }
      overrides.roles = { ...(overrides.roles ?? {}), planner: createAgentConfig(value) };
      i += 1;
      continue;
    }
    if (current === "--planner-model") {
      const value = args[i + 1];
      if (!value) return { task: "", overrides, error: errors.missingPlannerModel };
      overrides.roles = { ...(overrides.roles ?? {}), planner: { ...(overrides.roles?.planner ?? {}), model: value } };
      i += 1;
      continue;
    }
    if (current === "--implementer") {
      const value = args[i + 1];
      if (!value) return { task: "", overrides, error: errors.missingImplementer };
      if (!isAgentType(value)) {
        return { task: "", overrides, error: formatMessage(errors.unknownOption, { option: `${current} ${value}` }) };
      }
      overrides.roles = { ...(overrides.roles ?? {}), implementer: createAgentConfig(value) };
      i += 1;
      continue;
    }
    if (current === "--implementer-model") {
      const value = args[i + 1];
      if (!value) return { task: "", overrides, error: errors.missingImplementerModel };
      overrides.roles = { ...(overrides.roles ?? {}), implementer: { ...(overrides.roles?.implementer ?? {}), model: value } };
      i += 1;
      continue;
    }
    if (current.startsWith("--")) {
      return { task: "", overrides, error: formatMessage(errors.unknownOption, { option: current }) };
    }
    taskParts.push(current);
  }
  return { task: taskParts.join(" ").trim(), overrides, review, autoFix };
}

function parseRunIdArgs(args: string[], allowFeedback: boolean): ParsedRunIdArgs {
  const errors = getConfig().messages.cli.errors;
  let runId = "";
  let feedback: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const current = args[i];
    if (!current) continue;
    if (current === "--feedback" && allowFeedback) {
      const value = args[i + 1];
      if (!value) return { runId: "", error: errors.missingFeedback };
      feedback = value;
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
  return { runId, feedback };
}

function usageText(): string {
  const usage = getConfig().messages.cli.usage;
  return [
    usage.header,
    "",
    "Commands:",
    `  ${usage.commands.run}`,
    `  ${usage.commands.plan}`,
    `  ${usage.commands.implement}`,
    `  ${usage.commands.replan}`,
    `  ${usage.commands.help}`,
    `  ${usage.commands.version}`,
    "",
    usage.options.header,
    `  ${usage.options.tools}`,
    `  ${usage.options.planner}`,
    `  ${usage.options.implementer}`,
    `  ${usage.options.plannerModel}`,
    `  ${usage.options.implementerModel}`
  ].join("\n");
}

export async function runCli(args: string[]): Promise<CliResult> {
  const [command, ...rest] = args;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    return { code: 0, stdout: `${usageText()}\n`, stderr: "" };
  }
  if (command === "version" || command === "--version" || command === "-v") {
    return { code: 0, stdout: `${VERSION}\n`, stderr: "" };
  }
  if (command === "run" || command === "plan") {
    const cliErrors = getConfig().messages.cli.errors;
    const cliSuccess = getConfig().messages.cli.success;
    const parsed = parseRunArgs(rest);
    if (parsed.error) return { code: 1, stdout: "", stderr: `${parsed.error}\n` };
    const task = parsed.task;
    if (task === "") return { code: 1, stdout: "", stderr: `${cliErrors.missingTask}\n` };
    const config = mergeConfig(parsed.overrides);
    const pipelineResult =
      command === "run"
        ? await runPipeline(
            task,
            process.cwd(),
            config,
            (message) => process.stderr.write(`${message}\n`),
            { review: parsed.review || parsed.autoFix, autoFix: parsed.autoFix }
          )
        : await runPlanPhase({
            task,
            cwd: process.cwd(),
            config,
            onStatus: (message) => process.stderr.write(`${message}\n`)
          });
    if (!pipelineResult.success) {
      return { code: 1, stdout: "", stderr: `${pipelineResult.error ?? cliErrors.pipelineFailed}\n` };
    }
    if (command === "plan") {
      return {
        code: 0,
        stdout: [formatMessage(cliSuccess.planOnly, { runId: pipelineResult.runId }), formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }), ""].join("\n"),
        stderr: ""
      };
    }
    return {
      code: 0,
      stdout: [cliSuccess.runComplete, formatMessage(cliSuccess.runId, { runId: pipelineResult.runId }), formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }), ""].join("\n"),
      stderr: ""
    };
  }
  if (command === "implement") {
    const cliErrors = getConfig().messages.cli.errors;
    const cliSuccess = getConfig().messages.cli.success;
    const parsed = parseRunIdArgs(rest, false);
    if (parsed.error) return { code: 1, stdout: "", stderr: `${parsed.error}\n` };
    const runDir = resolveRunDir(process.cwd(), parsed.runId);
    if (!existsSync(runDir.planPath)) return { code: 1, stdout: "", stderr: `${cliErrors.unknownRunId}\n` };
    const config = mergeConfig({});
    const pipelineResult = await runImplementPhase({
      runId: parsed.runId,
      cwd: process.cwd(),
      config,
      onStatus: (message) => process.stderr.write(`${message}\n`)
    });
    if (!pipelineResult.success) {
      return { code: 1, stdout: "", stderr: `${pipelineResult.error ?? cliErrors.pipelineFailed}\n` };
    }
    return {
      code: 0,
      stdout: [formatMessage(cliSuccess.implementOnly, { runId: pipelineResult.runId }), formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }), ""].join("\n"),
      stderr: ""
    };
  }
  if (command === "replan") {
    const cliErrors = getConfig().messages.cli.errors;
    const cliSuccess = getConfig().messages.cli.success;
    const parsed = parseRunIdArgs(rest, true);
    if (parsed.error) return { code: 1, stdout: "", stderr: `${parsed.error}\n` };
    const runDir = resolveRunDir(process.cwd(), parsed.runId);
    if (!existsSync(runDir.planPath)) return { code: 1, stdout: "", stderr: `${cliErrors.unknownRunId}\n` };
    const config = mergeConfig({});
    const pipelineResult = await runReplanPhase({
      runId: parsed.runId,
      feedback: parsed.feedback,
      cwd: process.cwd(),
      config,
      onStatus: (message) => process.stderr.write(`${message}\n`)
    });
    if (!pipelineResult.success) {
      return { code: 1, stdout: "", stderr: `${pipelineResult.error ?? cliErrors.pipelineFailed}\n` };
    }
    return {
      code: 0,
      stdout: [formatMessage(cliSuccess.replanStarted, { runId: pipelineResult.runId }), formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }), ""].join("\n"),
      stderr: ""
    };
  }
  return {
    code: 1,
    stdout: "",
    stderr: `${formatMessage(getConfig().messages.cli.errors.unknownCommand, { command })}\n`
  };
}
