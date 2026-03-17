export type AgentOutput = { agent: string; stream: "stdout" | "stderr"; line: string };
export type ProgressStream = { write: (chunk: string) => unknown; isTTY?: boolean };
export type ParallelTaskEvent = { taskId: string; file: string; status: "success" | "error" | "skipped"; durationMs?: number; details?: string };
export type WaveEvent = { index: number; total: number; status: "success" | "partial" | "error"; details?: string };
export type ProgressReporter = {
  startPhase: (label: string) => void;
  endPhase: () => void;
  onAgentOutput: (event: AgentOutput) => void;
  startWave: (index: number, total: number) => void;
  finishParallelTask: (event: ParallelTaskEvent) => void;
  finishWave: (event: WaveEvent) => void;
  dispose: () => void;
};

type ReporterOptions = {
  verbose: boolean;
  stream?: ProgressStream;
  onStatus?: (msg: string) => void;
};
type FileChange = { action: "erstellt" | "geaendert"; path: string };

const SPINNER_FRAMES = ["\u280b", "\u2819", "\u2839", "\u2838", "\u283c", "\u2834", "\u2826", "\u2827", "\u2807", "\u280f"];
const FILE_PATTERNS: Array<{ pattern: RegExp; action: FileChange["action"] }> = [
  { pattern: /Tool:\s*create_file\s+(\S+)/i, action: "erstellt" },
  { pattern: /Tool:\s*(?:write_file|edit_file)\s+(\S+)/i, action: "geaendert" },
  { pattern: /(?:Create|Created|Creating)\s+file\s+[`"']?([^\s`"']+\.\w+)[`"']?/i, action: "erstellt" },
  { pattern: /(?:Write|Wrote|Writing|Edit|Edited|Editing|Update|Updated)\s+file\s+[`"']?([^\s`"']+\.\w+)[`"']?/i, action: "geaendert" }
];

function sanitizePath(path: string): string {
  return path.replace(/[`"',;:]+$/g, "");
}

function detectFileChange(line: string): FileChange | null {
  const entry = FILE_PATTERNS
    .map((item) => ({ item, match: item.pattern.exec(line) }))
    .find((candidate) => Boolean(candidate.match?.[1]));
  const path = entry?.match?.[1];
  if (!entry || !path) return null;
  return { action: entry.item.action, path: sanitizePath(path) };
}

function clearLine(stream: ProgressStream): void {
  stream.write("\r\x1b[2K");
}

export function createProgressReporter(options: ReporterOptions): ProgressReporter {
  let phase = "";
  let startedAt = 0;
  let frameIndex = 0;
  let intervalId: NodeJS.Timeout | undefined;
  let dotActive = false;
  const sink = (line: string): void => {
    if (options.stream) {
      options.stream.write(`${line}\n`);
      return;
    }
    options.onStatus?.(line);
  };
  const flushDots = (): void => {
    if (!dotActive || !options.stream || options.stream.isTTY) return;
    options.stream.write("\n");
    dotActive = false;
  };
  const renderSpinner = (): void => {
    if (!options.stream?.isTTY) return;
    const frame = SPINNER_FRAMES[frameIndex % SPINNER_FRAMES.length] ?? SPINNER_FRAMES[0] ?? "*";
    const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    frameIndex += 1;
    clearLine(options.stream);
    options.stream.write(`  ${frame} ${phase} arbeitet... (${elapsed}s)`);
  };
  const writeCompactEvent = (line: string): void => {
    const change = detectFileChange(line);
    if (!change) return;
    if (options.stream?.isTTY) clearLine(options.stream);
    flushDots();
    sink(`  * Datei ${change.action}: ${change.path}`);
    if (options.stream?.isTTY && intervalId) renderSpinner();
  };
  const stop = (): void => {
    if (intervalId) clearInterval(intervalId);
    intervalId = undefined;
    if (options.stream?.isTTY) clearLine(options.stream);
    flushDots();
  };
  const formatSeconds = (durationMs?: number): string => durationMs === undefined ? "" : ` (${Math.max(1, Math.round(durationMs / 1000))}s)`;
  return {
    startPhase: (label: string) => {
      if (options.verbose) return;
      stop();
      phase = label;
      startedAt = Date.now();
      frameIndex = 0;
      if (options.stream?.isTTY) {
        renderSpinner();
        intervalId = setInterval(renderSpinner, 80);
        return;
      }
      if (options.stream) {
        intervalId = setInterval(() => {
          dotActive = true;
          options.stream?.write(".");
        }, 5000);
        return;
      }
      intervalId = setInterval(() => {
        const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        options.onStatus?.(`  - ${phase} arbeitet... (${elapsed}s)`);
      }, 1000);
    },
    endPhase: () => stop(),
    onAgentOutput: (event: AgentOutput) => {
      if (options.verbose) {
        if (options.stream?.isTTY) clearLine(options.stream);
        flushDots();
        sink(`[${event.agent} ${event.stream}] ${event.line}`);
        return;
      }
      writeCompactEvent(event.line);
    },
    startWave: (index: number, total: number) => {
      stop();
      sink(`Wave ${index}/${total}`);
    },
    finishParallelTask: (event: ParallelTaskEvent) => {
      stop();
      const status = event.status === "success" ? "OK" : event.status === "error" ? "ERR" : "SKIP";
      sink(`  - ${event.taskId} (${event.file}) ${status}${formatSeconds(event.durationMs)}${event.details ? `: ${event.details}` : ""}`);
    },
    finishWave: (event: WaveEvent) => {
      stop();
      sink(`Wave ${event.index}/${event.total}: Merge + Check ${event.status.toUpperCase()}${event.details ? ` - ${event.details}` : ""}`);
    },
    dispose: () => stop()
  };
}
