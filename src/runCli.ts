/**
 * @fileoverview CLI argument parsing and command dispatch.
 *
 * The CLI supports help/version output and the `run` command, translating
 * user flags into pipeline configuration overrides.
 *
 * @module runCli
 * @packageDocumentation
 */
import { createRequire } from "node:module";
import { getConfig, renderConfigTemplate } from "./config/runtime.js";
import { createAgentConfig, mergeConfig, type PipelineConfigOverrides } from "./defaults.js";
import { runPipeline } from "./pipeline.js";

/**
 * Result returned by the CLI handler.
 */
export type CliResult = {
  /** Exit code to return to the shell. */
  code: number;
  /** Stdout payload to print when successful. */
  stdout: string;
  /** Stderr payload to print when errors occur. */
  stderr: string;
};

type ParsedRunArgs = {
  task: string;
  overrides: PipelineConfigOverrides;
  error?: string;
};

const require = createRequire(import.meta.url);
const { version: VERSION } = require("../package.json") as { version: string };

/**
 * Formats a message template using configuration variables.
 */
function formatMessage(
  template: string,
  values: Record<string, unknown> = {}
): string {
  return renderConfigTemplate(template, values);
}

/**
 * Narrowing helper for supported agent types.
 */
function isAgentType(value: string): value is "claude" | "codex" {
  return value === "claude" || value === "codex";
}

/**
 * Parses arguments for the `run` command.
 */
function parseRunArgs(args: string[]): ParsedRunArgs {
  const taskParts: string[] = [];
  const overrides: PipelineConfigOverrides = {};
  const errors = getConfig().messages.cli.errors;

  for (let i = 0; i < args.length; i += 1) {
    const current = args[i];
    if (!current) {
      continue;
    }

    if (current === "--tools") {
      const value = args[i + 1];
      if (!value) {
        return { task: "", overrides, error: errors.missingTools };
      }

      overrides.roles = {
        ...(overrides.roles ?? {}),
        planner: { ...(overrides.roles?.planner ?? {}), allowedTools: value }
      };
      i += 1;
      continue;
    }

    if (current === "--planner") {
      const value = args[i + 1];
      if (!value) {
        return { task: "", overrides, error: errors.missingPlanner };
      }
      if (!isAgentType(value)) {
        return {
          task: "",
          overrides,
          error: formatMessage(errors.unknownOption, { option: `${current} ${value}` })
        };
      }

      overrides.roles = {
        ...(overrides.roles ?? {}),
        planner: createAgentConfig(value)
      };
      i += 1;
      continue;
    }

    if (current === "--planner-model") {
      const value = args[i + 1];
      if (!value) {
        return { task: "", overrides, error: errors.missingPlannerModel };
      }

      overrides.roles = {
        ...(overrides.roles ?? {}),
        planner: { ...(overrides.roles?.planner ?? {}), model: value }
      };
      i += 1;
      continue;
    }

    if (current === "--implementer") {
      const value = args[i + 1];
      if (!value) {
        return { task: "", overrides, error: errors.missingImplementer };
      }
      if (!isAgentType(value)) {
        return {
          task: "",
          overrides,
          error: formatMessage(errors.unknownOption, { option: `${current} ${value}` })
        };
      }

      overrides.roles = {
        ...(overrides.roles ?? {}),
        implementer: createAgentConfig(value)
      };
      i += 1;
      continue;
    }

    if (current === "--implementer-model") {
      const value = args[i + 1];
      if (!value) {
        return { task: "", overrides, error: errors.missingImplementerModel };
      }

      overrides.roles = {
        ...(overrides.roles ?? {}),
        implementer: { ...(overrides.roles?.implementer ?? {}), model: value }
      };
      i += 1;
      continue;
    }

    if (current.startsWith("--")) {
      return {
        task: "",
        overrides,
        error: formatMessage(errors.unknownOption, { option: current })
      };
    }

    taskParts.push(current);
  }

  return { task: taskParts.join(" ").trim(), overrides };
}

/**
 * Builds the CLI usage text from configured messages.
 */
function usageText(): string {
  const usage = getConfig().messages.cli.usage;

  return [
    usage.header,
    "",
    "Commands:",
    `  ${usage.commands.run}`,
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

/**
 * Runs the CLI command dispatcher.
 *
 * @param args - Raw CLI arguments (excluding node and script path).
 * @returns Result object with exit code and output.
 */
export async function runCli(args: string[]): Promise<CliResult> {
  const [command, ...rest] = args;

  if (!command || command === "help" || command === "--help" || command === "-h") {
    return { code: 0, stdout: `${usageText()}\n`, stderr: "" };
  }

  if (command === "version" || command === "--version" || command === "-v") {
    return { code: 0, stdout: `${VERSION}\n`, stderr: "" };
  }

  if (command === "run") {
    const cliErrors = getConfig().messages.cli.errors;
    const cliSuccess = getConfig().messages.cli.success;
    const parsed = parseRunArgs(rest);
    if (parsed.error) {
      return {
        code: 1,
        stdout: "",
        stderr: `${parsed.error}\n`
      };
    }

    const task = parsed.task;
    if (task === "") {
      return {
        code: 1,
        stdout: "",
        stderr: `${cliErrors.missingTask}\n`
      };
    }

    const config = mergeConfig(parsed.overrides);
    const pipelineResult = await runPipeline(
      task,
      process.cwd(),
      config,
      (message) => {
        process.stderr.write(`${message}\n`);
      }
    );
    if (!pipelineResult.success) {
      return {
        code: 1,
        stdout: "",
        stderr: `${pipelineResult.error ?? cliErrors.pipelineFailed}\n`
      };
    }

    return {
      code: 0,
      stdout: [
        cliSuccess.runComplete,
        formatMessage(cliSuccess.runId, { runId: pipelineResult.runId }),
        formatMessage(cliSuccess.planPath, { planPath: pipelineResult.planPath }),
        ""
      ].join("\n"),
      stderr: ""
    };
  }

  return {
    code: 1,
    stdout: "",
    stderr: `${formatMessage(getConfig().messages.cli.errors.unknownCommand, {
      command
    })}\n`
  };
}
