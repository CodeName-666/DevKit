import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AnyAgentConfig } from "./agents/types.js";
import { runSubprocess } from "./subprocess.js";

export type StructuredTaskInterfaceContract = {
  exports: string[];
  imports: string[];
};

export type StructuredTask = {
  id: string;
  file: string;
  action: "create" | "modify" | "delete" | "update";
  description: string;
  depends_on: string[];
  interface_contract?: StructuredTaskInterfaceContract;
};

export type StructuredRefinement = {
  goal: string;
  vision_alignment: string;
  architecture_impact: {
    files_current: number;
    files_after: number;
    new_files: string[];
    modified_files: string[];
    loc_estimate: string;
    call_depth_ok: boolean;
    import_budget_ok: boolean;
    budget_notes: string;
  };
  current_state: string;
  target_state: string;
  resolved_questions: Array<{ question: string; decision: string; reason: string }>;
  risks: string[];
  acceptance: string[];
  tasks: StructuredTask[];
  follow_up: Array<{ title: string; reason: string }>;
  open_questions: string[];
};

export type DagNode = {
  task: StructuredTask;
  dependsOn: Set<string>;
  dependedBy: Set<string>;
};
export type TaskPoolResult<T> = { index: number; value: T };
export type TaskExecutionResult = { task: StructuredTask; status: "success" | "error"; durationMs: number; changedFiles: string[]; patchPath: string; error?: string };

const TASK_ACTIONS = new Set<StructuredTask["action"]>(["create", "modify", "delete", "update"]);

function readObject(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`ungueltiges Objekt fuer ${name}`);
  return value as Record<string, unknown>;
}

function readString(value: unknown, name: string): string {
  if (typeof value !== "string") throw new Error(`ungueltiger String fuer ${name}`);
  return value;
}

function readNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`ungueltige Zahl fuer ${name}`);
  return value;
}

function readBoolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new Error(`ungueltiger Boolean fuer ${name}`);
  return value;
}

function readStringList(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) throw new Error(`ungueltige String-Liste fuer ${name}`);
  return value as string[];
}

function readObjectList<T>(value: unknown, name: string, map: (entry: unknown, index: number) => T): T[] {
  if (!Array.isArray(value)) throw new Error(`ungueltige Objekt-Liste fuer ${name}`);
  return value.map(map);
}

function readTaskContract(value: unknown, name: string): StructuredTaskInterfaceContract | undefined {
  if (value === undefined || value === null) return undefined;
  const contract = readObject(value, name);
  return { exports: readStringList(contract.exports, `${name}.exports`), imports: readStringList(contract.imports, `${name}.imports`) };
}

function readTask(entry: unknown, index: number): StructuredTask {
  const item = readObject(entry, `tasks[${index}]`);
  const action = readString(item.action, `tasks[${index}].action`) as StructuredTask["action"];
  if (!TASK_ACTIONS.has(action)) throw new Error(`ungueltige Aktion fuer tasks[${index}].action`);
  const interfaceContract = item.interface_contract === undefined || item.interface_contract === null ? undefined : readTaskContract(item.interface_contract, `tasks[${index}].interface_contract`);
  return {
    id: item.id === undefined ? `task-${index + 1}` : readString(item.id, `tasks[${index}].id`),
    file: readString(item.file, `tasks[${index}].file`),
    action,
    description: readString(item.description, `tasks[${index}].description`),
    depends_on: item.depends_on === undefined ? [] : readStringList(item.depends_on, `tasks[${index}].depends_on`),
    ...(interfaceContract ? { interface_contract: interfaceContract } : {})
  };
}

export function buildDag(tasks: StructuredTask[]): DagNode[] {
  const byId = new Map<string, DagNode>();
  tasks.forEach((task) => {
    if (byId.has(task.id)) throw new Error(`doppelte Task-ID: ${task.id}`);
    byId.set(task.id, { task, dependsOn: new Set(task.depends_on), dependedBy: new Set<string>() });
  });
  byId.forEach((node) => node.dependsOn.forEach((dependencyId) => {
    const dependency = byId.get(dependencyId);
    if (!dependency) throw new Error(`unbekannte depends_on-Referenz: ${dependencyId}`);
    dependency.dependedBy.add(node.task.id);
  }));
  return [...byId.values()];
}

export function computeWaves(dag: DagNode[]): StructuredTask[][] {
  const remaining = new Map(dag.map((node) => [node.task.id, { node, indegree: node.dependsOn.size }]));
  const waves: StructuredTask[][] = [];
  while (remaining.size > 0) {
    const ready = [...remaining.values()].filter((entry) => entry.indegree === 0).map((entry) => entry.node.task);
    if (ready.length === 0) throw new Error(`zyklische Abhaengigkeit: ${[...remaining.keys()].join(" -> ")}`);
    waves.push(ready);
    ready.forEach((task) => {
      const current = remaining.get(task.id);
      remaining.delete(task.id);
      current?.node.dependedBy.forEach((nextId) => {
        const next = remaining.get(nextId);
        if (next) next.indegree -= 1;
      });
    });
  }
  return waves;
}

export function validateDag(dag: DagNode[]): void {
  const ids = new Set<string>();
  dag.forEach((node) => {
    if (ids.has(node.task.id)) throw new Error(`doppelte Task-ID: ${node.task.id}`);
    ids.add(node.task.id);
  });
  computeWaves(dag);
}

export function parseStructuredRefinement(raw: string): StructuredRefinement {
  const parsed = readObject(JSON.parse(raw) as unknown, "refinement");
  const impact = readObject(parsed.architecture_impact, "architecture_impact");
  const tasks = readObjectList(parsed.tasks, "tasks", (entry, index) => readTask(entry, index));
  validateDag(buildDag(tasks));
  return {
    goal: readString(parsed.goal, "goal"),
    vision_alignment: readString(parsed.vision_alignment, "vision_alignment"),
    architecture_impact: {
      files_current: readNumber(impact.files_current, "architecture_impact.files_current"),
      files_after: readNumber(impact.files_after, "architecture_impact.files_after"),
      new_files: readStringList(impact.new_files, "architecture_impact.new_files"),
      modified_files: readStringList(impact.modified_files, "architecture_impact.modified_files"),
      loc_estimate: readString(impact.loc_estimate, "architecture_impact.loc_estimate"),
      call_depth_ok: readBoolean(impact.call_depth_ok, "architecture_impact.call_depth_ok"),
      import_budget_ok: readBoolean(impact.import_budget_ok, "architecture_impact.import_budget_ok"),
      budget_notes: readString(impact.budget_notes, "architecture_impact.budget_notes")
    },
    current_state: readString(parsed.current_state, "current_state"),
    target_state: readString(parsed.target_state, "target_state"),
    resolved_questions: readObjectList(parsed.resolved_questions, "resolved_questions", (entry, index) => { const item = readObject(entry, `resolved_questions[${index}]`); return { question: readString(item.question, `resolved_questions[${index}].question`), decision: readString(item.decision, `resolved_questions[${index}].decision`), reason: readString(item.reason, `resolved_questions[${index}].reason`) }; }),
    risks: readStringList(parsed.risks, "risks"),
    acceptance: readStringList(parsed.acceptance, "acceptance"),
    tasks,
    follow_up: readObjectList(parsed.follow_up, "follow_up", (entry, index) => { const item = readObject(entry, `follow_up[${index}]`); return { title: readString(item.title, `follow_up[${index}].title`), reason: readString(item.reason, `follow_up[${index}].reason`) }; }),
    open_questions: readStringList(parsed.open_questions, "open_questions")
  };
}

export function renderStructuredPlanMarkdown(refinement: StructuredRefinement): string {
  const taskLines = refinement.tasks.length === 0 ? ["Keine konkreten Tasks definiert. Details siehe refinement.json."] : refinement.tasks.map((task, index) => `${index + 1}. [${task.id}] \`${task.file}\` - ${task.action}: ${task.description} (${task.depends_on.length === 0 ? "keine Abhaengigkeiten" : `depends_on: ${task.depends_on.join(", ")}`})`);
  const acceptanceLines = refinement.acceptance.length === 0 ? ["- Keine Abnahmekriterien definiert. Details siehe refinement.json."] : refinement.acceptance.map((entry) => `- ${entry}`);
  return [`# Plan: ${refinement.goal}`, "", "## Kurzbeschreibung", refinement.target_state, "", "## Verbindliche Quelle", "Dieser Structured-Run wird durch `refinement.json` gesteuert.", "Bei Widerspruechen gilt immer `refinement.json`.", "", "## Aktueller Stand", refinement.current_state, "", "## Umsetzungsschritte", ...taskLines, "", "## Abnahmekriterien", ...acceptanceLines, "", "## Hinweise", "Weitere Details, Risiken und offene Fragen stehen in `refinement.json`.", ""].join("\n");
}

function worktreeRoot(cwd: string, runId: string): string {
  return resolve(cwd, ".agent", "worktrees", runId);
}

export async function createTaskWorktree(cwd: string, runId: string, taskId: string): Promise<string> {
  const basePath = worktreeRoot(cwd, runId);
  const taskPath = join(basePath, taskId);
  mkdirSync(basePath, { recursive: true });
  const result = await runSubprocess({ command: "git", args: ["worktree", "add", "--detach", taskPath], cwd });
  if (result.exitCode !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || `worktree fehlgeschlagen fuer ${taskId}`);
  return taskPath;
}

export async function extractTaskPatch(worktreePath: string): Promise<string> {
  const result = await runSubprocess({ command: "git", args: ["diff", "--binary", "--no-color"], cwd: worktreePath });
  if (result.exitCode !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || "patch konnte nicht erzeugt werden");
  return result.stdout;
}

export async function cleanupWorktree(cwd: string, worktreePath: string): Promise<void> {
  const result = await runSubprocess({ command: "git", args: ["worktree", "remove", "--force", worktreePath], cwd });
  if (result.exitCode !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || `worktree konnte nicht entfernt werden: ${worktreePath}`);
}

export async function readGitStatusSnapshot(cwd: string): Promise<string | null> {
  if (!existsSync(join(cwd, ".git"))) return null;
  const result = await runSubprocess({ command: "git", args: ["status", "--porcelain", "--untracked-files=all"], cwd });
  return result.exitCode === 0 ? result.stdout : null;
}

export function extractChangedFiles(status: string | null): string[] {
  if (!status) return [];
  return status.split(/\r?\n/).filter(Boolean).map((line) => {
    const entry = line.slice(3).trim();
    const parts = entry.split(" -> ");
    return parts[parts.length - 1] ?? entry;
  });
}

export function findScopeViolations(changedFiles: string[], scopePaths: string[], cwd: string): string[] {
  if (scopePaths.length === 0) return [];
  const scopes = scopePaths.map((scope) => resolve(cwd, scope).replace(/\\/g, "/"));
  return changedFiles.filter((file) => {
    const absoluteFile = resolve(cwd, file).replace(/\\/g, "/");
    return !scopes.some((scope) => absoluteFile === scope || absoluteFile.startsWith(`${scope}/`));
  });
}

export function formatScopeViolation(violations: string[]): string {
  const preview = violations.slice(0, 5).join(", ");
  return `Scope-Verletzung: ${preview}${violations.length > 5 ? ` (+${violations.length - 5} weitere)` : ""}`;
}

function resolveCliRuntime(): "native" | "windows-cmd" {
  return process.platform === "win32" || (process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME)) ? "windows-cmd" : "native";
}

export async function runTaskPool<T, R>(tasks: T[], limit: number, runner: (task: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  const active: Array<{ token: number; promise: Promise<TaskPoolResult<R> & { token: number }> }> = [];
  let cursor = 0;
  let token = 0;
  while (cursor < tasks.length || active.length > 0) {
    while (cursor < tasks.length && active.length < Math.max(1, limit)) {
      const taskIndex = cursor;
      const task = tasks[taskIndex];
      const nextToken = token;
      active.push({ token: nextToken, promise: runner(task as T, taskIndex).then((value) => ({ token: nextToken, index: taskIndex, value })) });
      cursor += 1;
      token += 1;
    }
    const settled = await Promise.race(active.map((entry) => entry.promise));
    const activeIndex = active.findIndex((entry) => entry.token === settled.token);
    if (activeIndex >= 0) active.splice(activeIndex, 1);
    results[settled.index] = settled.value;
  }
  return results;
}

export async function applyPatch(cwd: string, patchPath: string): Promise<string> {
  const result = await runSubprocess({ command: "git", args: ["apply", "--whitespace=nowarn", patchPath], cwd });
  return result.exitCode === 0 ? "" : result.stderr.trim() || result.stdout.trim() || `Patch konnte nicht angewendet werden: ${patchPath}`;
}

export async function runTypecheck(cwd: string): Promise<string> {
  const result = await runSubprocess({ command: "npx", args: ["tsc", "--noEmit"], cwd });
  return result.exitCode === 0 ? "" : result.stderr.trim() || result.stdout.trim() || "TypeScript-Check fehlgeschlagen";
}

export async function executeTaskWorktree(options: { cwd: string; runId: string; task: StructuredTask; prompt: string; implementerConfig: AnyAgentConfig; stdoutPath: string; stderrPath: string; patchPath: string; reporter?: { onAgentOutput: (event: { agent: string; stream: "stdout" | "stderr"; line: string }) => void }; onStatus?: (msg: string) => void }): Promise<TaskExecutionResult> {
  const { createAgent } = await import("./agents/index.js");
  const startedAt = Date.now();
  let worktreePath = "";
  try {
    worktreePath = await createTaskWorktree(options.cwd, options.runId, options.task.id);
    const implementer = createAgent(options.implementerConfig);
    const result = await implementer.run({ cwd: worktreePath, input: options.prompt, runtime: resolveCliRuntime(), onStdoutChunk: (chunk) => chunk.split(/\r?\n/).filter(Boolean).forEach((line) => options.reporter?.onAgentOutput({ agent: `${implementer.type}/${options.task.id}`, stream: "stdout", line })), onStderrChunk: (chunk) => chunk.split(/\r?\n/).filter(Boolean).forEach((line) => options.reporter?.onAgentOutput({ agent: `${implementer.type}/${options.task.id}`, stream: "stderr", line })) });
    writeFileSync(options.stdoutPath, result.stdout, "utf8");
    writeFileSync(options.stderrPath, result.stderr, "utf8");
    if (result.exitCode !== 0) return { task: options.task, status: "error", durationMs: Date.now() - startedAt, changedFiles: [], patchPath: options.patchPath, error: result.stderr.trim() || result.stdout.trim() || `${implementer.type} fehlgeschlagen` };
    const status = await readGitStatusSnapshot(worktreePath);
    const changedFiles = extractChangedFiles(status);
    const violations = findScopeViolations(changedFiles, [options.task.file], worktreePath);
    if (violations.length > 0) return { task: options.task, status: "error", durationMs: Date.now() - startedAt, changedFiles, patchPath: options.patchPath, error: formatScopeViolation(violations) };
    const patch = await extractTaskPatch(worktreePath);
    writeFileSync(options.patchPath, patch, "utf8");
    return patch.trim() === "" ? { task: options.task, status: "error", durationMs: Date.now() - startedAt, changedFiles, patchPath: options.patchPath, error: "keine Dateiaenderungen" } : { task: options.task, status: "success", durationMs: Date.now() - startedAt, changedFiles, patchPath: options.patchPath };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unbekannter Fehler";
    writeFileSync(options.stderrPath, message, "utf8");
    return { task: options.task, status: "error", durationMs: Date.now() - startedAt, changedFiles: [], patchPath: options.patchPath, error: message };
  } finally {
    if (worktreePath !== "") {
      try { await cleanupWorktree(options.cwd, worktreePath); } catch (error) { options.onStatus?.(`[devkit] Worktree-Cleanup fehlgeschlagen fuer ${options.task.id}: ${error instanceof Error ? error.message : "Unbekannter Fehler"}`); }
    }
  }
}
