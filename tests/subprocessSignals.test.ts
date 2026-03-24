import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runSubprocess } from "../src/subprocess.js";
import { spawn } from "node:child_process";

vi.mock("node:child_process", () => ({
  spawn: vi.fn()
}));

type MockStream = EventEmitter & {
  setEncoding: ReturnType<typeof vi.fn>;
  setDefaultEncoding?: ReturnType<typeof vi.fn>;
  end?: ReturnType<typeof vi.fn>;
};

function createStream(): MockStream {
  return Object.assign(new EventEmitter(), { setEncoding: vi.fn(), setDefaultEncoding: vi.fn(), end: vi.fn() });
}

function createChild() {
  const child = Object.assign(new EventEmitter(), {
    stdout: createStream(),
    stderr: createStream(),
    stdin: createStream(),
    kill: vi.fn((signal: string) => {
      if (signal === "SIGKILL") child.emit("close", null);
      return true;
    })
  });
  return child;
}

const spawnMock = vi.mocked(spawn);

describe("runSubprocess signal handling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    spawnMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("eskaliert von SIGINT ueber SIGTERM zu SIGKILL", async () => {
    const child = createChild();
    const existingListeners = new Set(process.listeners("SIGINT"));
    spawnMock.mockReturnValue(child as never);

    const resultPromise = runSubprocess({ command: "node", args: ["child.js"], cwd: process.cwd() });
    const onSigint = process.listeners("SIGINT").find((listener) => !existingListeners.has(listener));
    expect(onSigint).toBeTypeOf("function");
    onSigint?.("SIGINT");
    expect(child.kill).toHaveBeenNthCalledWith(1, "SIGINT");

    await vi.advanceTimersByTimeAsync(250);
    expect(child.kill).toHaveBeenNthCalledWith(2, "SIGTERM");

    await vi.advanceTimersByTimeAsync(2_000);
    expect(child.kill).toHaveBeenNthCalledWith(3, "SIGKILL");

    await expect(resultPromise).resolves.toMatchObject({ exitCode: 130, stderr: "aborted by SIGINT\n" });
  });

  test("liefert stdin-pipe-fehler als subprocess-fehler", async () => {
    const child = createChild();
    spawnMock.mockReturnValue(child as never);

    const resultPromise = runSubprocess({ command: "node", args: ["child.js"], cwd: process.cwd(), stdin: "prompt" });
    child.stdin.emit("error", new Error("write EPIPE"));

    await expect(resultPromise).resolves.toMatchObject({ exitCode: 1, stderr: "write EPIPE\n" });
  });
});
