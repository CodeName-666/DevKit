import { afterEach, describe, expect, test, vi } from "vitest";
import { createProgressReporter } from "../src/progress.js";

type FakeStream = { isTTY?: boolean; chunks: string[]; write: (chunk: string) => boolean };

function createStream(isTTY = true): FakeStream {
  const chunks: string[] = [];
  return {
    isTTY,
    chunks,
    write: (chunk: string) => {
      chunks.push(chunk);
      return true;
    }
  };
}

describe("progress reporter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("compact reporter zeigt spinner und datei-events", () => {
    const stream = createStream(true);
    const reporter = createProgressReporter({ verbose: false, stream });

    reporter.startPhase("Implementer");
    reporter.onAgentOutput({
      agent: "codex",
      stream: "stdout",
      line: "Tool: edit_file src/main.ts"
    });
    reporter.endPhase();

    const output = stream.chunks.join("");
    expect(output).toContain("Implementer arbeitet...");
    expect(output).toContain("Datei geaendert: src/main.ts");
  });

  test("verbose reporter reicht agent-output vollstaendig durch", () => {
    const messages: string[] = [];
    const reporter = createProgressReporter({
      verbose: true,
      onStatus: (message) => messages.push(message)
    });

    reporter.startPhase("Planer");
    reporter.onAgentOutput({
      agent: "claude",
      stream: "stderr",
      line: "Ich analysiere die Aufgabe"
    });
    reporter.endPhase();

    expect(messages).toEqual(["[claude stderr] Ich analysiere die Aufgabe"]);
  });

  test("non-tty fallback schreibt punkte waehrend der phase", () => {
    vi.useFakeTimers();
    const stream = createStream(false);
    const reporter = createProgressReporter({ verbose: false, stream });

    reporter.startPhase("Planer");
    vi.advanceTimersByTime(5000);
    reporter.endPhase();

    expect(stream.chunks.join("")).toContain(".\n");
  });
});
