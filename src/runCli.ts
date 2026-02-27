import { createRequire } from "node:module";
import { getConfig, renderConfigTemplate } from "./config/runtime.js";
import { mergeConfig, type PipelineConfigOverrides } from "./defaults.js";
import { runPipeline } from "./pipeline.js";

export type CliResult = {
  code: number;
  stdout: string;
  stderr: string;
};

type ParsedRunArgs = {
  task: string;
  overrides: PipelineConfigOverrides;
  error?: string;
};

const require = createRequire(import.meta.url);
const { version: VERSION } = require("../package.json") as { version: string };

function formatMessage(
  template: string,
  values: Record<string, unknown> = {}
): string {
  return renderConfigTemplate(template, values);
}

function parsePositiveInt(raw: string): number | null {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return null;
  }

  return parsed;
}

function parseRunArgs(args: string[]): ParsedRunArgs {
  const taskParts: string[] = [];
  const overrides: PipelineConfigOverrides = {};
  const errors = getConfig().messages.cli.errors;

  for (let i = 0; i < args.length; i += 1) {
    const current = args[i];
    if (!current) {
      continue;
    }

    if (current === "--max-turns") {
      const value = args[i + 1];
      if (!value) {
        return { task: "", overrides, error: errors.missingMaxTurns };
      }

      const maxTurns = parsePositiveInt(value);
      if (maxTurns === null) {
        return {
          task: "",
          overrides,
          error: errors.invalidMaxTurns
        };
      }

      overrides.claude = { ...(overrides.claude ?? {}), maxTurns };
      i += 1;
      continue;
    }

    if (current === "--tools") {
      const value = args[i + 1];
      if (!value) {
        return { task: "", overrides, error: errors.missingTools };
      }

      overrides.claude = { ...(overrides.claude ?? {}), allowedTools: value };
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
    `  ${usage.options.maxTurns}`,
    `  ${usage.options.tools}`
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
