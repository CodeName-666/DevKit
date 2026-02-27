import { createRequire } from "node:module";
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

  for (let i = 0; i < args.length; i += 1) {
    const current = args[i];
    if (!current) {
      continue;
    }

    if (current === "--max-turns") {
      const value = args[i + 1];
      if (!value) {
        return { task: "", overrides, error: "Fehlender Wert fuer --max-turns." };
      }

      const maxTurns = parsePositiveInt(value);
      if (maxTurns === null) {
        return {
          task: "",
          overrides,
          error: "--max-turns erwartet eine positive Ganzzahl."
        };
      }

      overrides.claude = { ...(overrides.claude ?? {}), maxTurns };
      i += 1;
      continue;
    }

    if (current === "--tools") {
      const value = args[i + 1];
      if (!value) {
        return { task: "", overrides, error: "Fehlender Wert fuer --tools." };
      }

      overrides.claude = { ...(overrides.claude ?? {}), allowedTools: value };
      i += 1;
      continue;
    }

    if (current.startsWith("--")) {
      return { task: "", overrides, error: `Unbekannte Option: ${current}` };
    }

    taskParts.push(current);
  }

  return { task: taskParts.join(" ").trim(), overrides };
}

function usageText(): string {
  return [
    "Usage: devkit <command> [options]",
    "",
    "Commands:",
    "  run <aufgabe>       Plan erstellen und implementieren",
    "  help                Show this help",
    "  version             Show CLI version",
    "",
    "Options fuer 'run':",
    "  --max-turns <n>     Max Claude-Turns (default: 10)",
    "  --tools <list>      Erlaubte Tools (default: Write,Read,Edit,Bash)"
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
        stderr: "Aufgabe fehlt. Nutzung: devkit run \"<aufgabe>\".\n"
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
        stderr: `${pipelineResult.error ?? "Pipeline fehlgeschlagen."}\n`
      };
    }

    return {
      code: 0,
      stdout: [
        "Run erfolgreich.",
        `Run-ID: ${pipelineResult.runId}`,
        `Plan: ${pipelineResult.planPath}`,
        ""
      ].join("\n"),
      stderr: ""
    };
  }

  return {
    code: 1,
    stdout: "",
    stderr: `Unknown command: ${command}\nRun "devkit help" for usage.\n`
  };
}
