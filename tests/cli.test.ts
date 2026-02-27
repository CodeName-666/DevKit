import { beforeEach, describe, expect, test, vi } from "vitest";
import { runPipeline } from "../src/pipeline.js";
import { runCli } from "../src/runCli.js";

vi.mock("../src/pipeline.js", () => ({
  runPipeline: vi.fn()
}));

const runPipelineMock = vi.mocked(runPipeline);

describe("runCli", () => {
  beforeEach(() => {
    runPipelineMock.mockReset();
  });

  test("shows help when no command is provided", async () => {
    const result = await runCli([]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: devkit");
    expect(result.stdout).toContain("run <aufgabe>");
    expect(result.stderr).toBe("");
  });

  test("prints version", async () => {
    const result = await runCli(["version"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe("0.1.0\n");
  });

  test("run ohne Aufgabe gibt Fehler", async () => {
    const result = await runCli(["run"]);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Aufgabe fehlt");
    expect(runPipelineMock).not.toHaveBeenCalled();
  });

  test("run mit Aufgabe ruft runPipeline auf", async () => {
    runPipelineMock.mockResolvedValue({
      success: true,
      runId: "2026-02-27_14-30-05",
      planPath: "/tmp/plan.md"
    });

    await runCli(["run", "Implementiere", "Feature", "X"]);

    expect(runPipelineMock).toHaveBeenCalledWith(
      "Implementiere Feature X",
      process.cwd()
    );
  });

  test("run zeigt Erfolg mit Run-ID und Plan-Pfad", async () => {
    runPipelineMock.mockResolvedValue({
      success: true,
      runId: "2026-02-27_14-30-05",
      planPath: "/tmp/plan.md"
    });

    const result = await runCli(["run", "Implementiere", "Feature", "X"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Run erfolgreich.");
    expect(result.stdout).toContain("2026-02-27_14-30-05");
    expect(result.stdout).toContain("/tmp/plan.md");
    expect(result.stderr).toBe("");
  });

  test("run zeigt Fehlermeldung bei Pipeline-Fehler", async () => {
    runPipelineMock.mockResolvedValue({
      success: false,
      runId: "2026-02-27_14-30-05",
      planPath: "/tmp/plan.md",
      error: "Claude Code fehlgeschlagen"
    });

    const result = await runCli(["run", "Implementiere", "Feature", "X"]);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Claude Code fehlgeschlagen");
  });

  test("hello-kommando existiert nicht mehr", async () => {
    const result = await runCli(["hello"]);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unknown command");
  });

  test("returns an error for unknown commands", async () => {
    const result = await runCli(["nope"]);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unknown command");
  });
});
