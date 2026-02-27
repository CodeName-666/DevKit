import { runPipeline } from "./pipeline.js";

export type CliResult = {
  code: number;
  stdout: string;
  stderr: string;
};

const VERSION = "0.1.0";

function usageText(): string {
  return [
    "Usage: devkit <command> [options]",
    "",
    "Commands:",
    "  run <aufgabe>       Plan erstellen und implementieren",
    "  help                Show this help",
    "  version             Show CLI version"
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
    const task = rest.join(" ").trim();
    if (task === "") {
      return {
        code: 1,
        stdout: "",
        stderr: "Aufgabe fehlt. Nutzung: devkit run \"<aufgabe>\".\n"
      };
    }

    const pipelineResult = await runPipeline(task, process.cwd());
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
