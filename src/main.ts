#!/usr/bin/env node
import { runCli } from "./runCli.js";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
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
