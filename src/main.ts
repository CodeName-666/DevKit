#!/usr/bin/env node
/**
 * @fileoverview DevKit CLI entry point.
 *
 * The shebang enables direct execution in Node.js, while the module keeps
 * CLI wiring minimal and delegates behavior to the runtime implementation.
 *
 * @module main
 * @packageDocumentation
 */
import { runCli } from "./runCli.js";
import { runTui } from "./tui.js";

/**
 * Runs the CLI with argv slicing and maps the result to process IO.
 *
 * @remarks
 * Keeping this function thin makes CLI behavior easy to test and reuse.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    const result = await runTui();
    process.exitCode = result.code;
    return;
  }

  const result = await runCli(args);

  if (result.stdout) {
    process.stdout.write(result.stdout);
  }

  if (result.stderr) {
    process.stderr.write(result.stderr);
  }

  process.exitCode = result.code;
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  process.stderr.write(`Unexpected error: ${message}\n`);
  process.exitCode = 1;
});
