# Entwicklungsplan: Strukturierung und Konfigurierbarkeit des DevKit-Projekts

## Ziel und Kontext

### Ziel
Den DevKit-CLI-Code strukturierter und besser konfigurierbar gestalten, ohne die in AGENTS.md definierten Architektur-Grenzen zu verletzen (max 15 Dateien, max 300 LOC/Datei, max 5 Imports, max 3 Abstraktionstiefe, keine unnötigen Klassen/Interfaces).

### Kontext
Das Projekt ist eine TypeScript-CLI mit 6 Source-Dateien (~371 LOC), die eine zweistufige Pipeline orchestriert (Claude Code → Codex CLI). Der Code ist bereits schlank, hat aber folgende strukturelle Schwachstellen:

1. **Hardcoded Values verstreut**: Claude-Args, Codex-Args, Tool-Listen, max-turns, Prompt-Templates stehen direkt in den jeweiligen Dateien — kein zentraler Überblick
2. **Version doppelt gepflegt**: `VERSION = "0.1.0"` in `runCli.ts` unabhängig von `package.json`
3. **Prompt-Templates nicht erweiterbar**: Fest codierte Strings in `prompt.ts` ohne Möglichkeit, sie pro Run zu variieren (z.B. andere Sprache, andere Plan-Struktur)
4. **Pipeline-Konfiguration unsichtbar**: Welche Claude-Args und Codex-Args genutzt werden, ist in lokalen Funktionen in `pipeline.ts` versteckt
5. **Kein Run-Artefakt für Konfiguration**: Ein Run erzeugt nur `plan.md`, aber nicht welche Konfiguration verwendet wurde (fehlende Reproduzierbarkeit)

### Leitprinzip (aus AGENTS.md §1.5)
> "Kein Wert wird externalisiert es sei denn ein Nutzer hat ihn tatsächlich geändert oder es ist ein Secret."

Daher wird **keine externe Config-Datei** eingeführt. Stattdessen: ein zentrales `defaults`-Modul mit typisierten Konstanten, die per CLI-Flag überschrieben werden können. Erst wenn ein Nutzer Werte tatsächlich ändert (via CLI), wird das relevant.

---

## Ist-Zustand: Probleme im Detail

| Problem | Datei | Zeilen | Auswirkung |
|---------|-------|--------|------------|
| Claude-Args hardcoded in lokaler Funktion | `pipeline.ts` | 13-24 | Nicht von außen steuerbar, nicht testbar ohne Mock |
| Codex-Args hardcoded in lokaler Funktion | `pipeline.ts` | 55-61 | Dito |
| WSL-Detection inline | `pipeline.ts` | 30-32 | Plattform-Logik vermischt mit Pipeline-Logik |
| VERSION-Konstante losgelöst von package.json | `runCli.ts` | 9 | Drift-Risiko bei Versionsupdate |
| Prompt-Templates als Inline-Strings | `prompt.ts` | 11-27, 29-34 | Nicht parametrisierbar (z.B. max-turns, allowed-tools) |
| Keine Persistierung der Run-Konfiguration | `runDir.ts` / `pipeline.ts` | — | Runs nicht reproduzierbar |
| CLI hat keinen Mechanismus für Optionen | `runCli.ts` | 22-69 | Konfiguration nur durch Code-Änderung möglich |

---

## Betroffene Dateien

### Lesen (Analyse, keine Änderung)
- `AGENTS.md` — Regelwerk als Leitplanke
- `tests/architecture/*.test.ts` — sicherstellen, dass Budgets eingehalten bleiben
- `tsconfig.json`, `tsconfig.build.json` — Build-Konfiguration

### Ändern
| Datei | Art der Änderung |
|-------|-----------------|
| `src/pipeline.ts` | Claude-/Codex-Args auslagern, PipelineConfig-Type annehmen |
| `src/runCli.ts` | CLI-Flags für Konfiguration parsen, VERSION aus package.json lesen |
| `src/prompt.ts` | Prompt-Funktionen parametrisierbarer gestalten |
| `src/runDir.ts` | Optional: Run-Config als JSON persistieren |
| `tests/pipeline.test.ts` | An neue Config-Signatur anpassen |
| `tests/architecture/behavior.test.ts` | An neue Config-Signatur anpassen |

### Erstellen
| Datei | Zweck |
|-------|-------|
| `src/defaults.ts` | Zentrale, typisierte Default-Werte (Claude-Args, Codex-Args, Prompt-Defaults) |
| `tests/defaults.test.ts` | Tests für Default-Werte und Merge-Verhalten |

---

## Schritt-für-Schritt Implementierung

### Schritt 1: `src/defaults.ts` — Zentrales Defaults-Modul

**Ziel**: Alle konfigurierbaren Werte an einem Ort sammeln. Kein "Magic" — nur ein Modul mit typisierten Konstanten und einer Merge-Funktion.

**Technische Details**:

```ts
// src/defaults.ts

export type PipelineConfig = {
  claude: {
    allowedTools: string;
    outputFormat: string;
    maxTurns: number;
    sessionPersistence: boolean;
  };
  codex: {
    bypassApprovals: boolean;
  };
};

export const DEFAULTS: PipelineConfig = {
  claude: {
    allowedTools: "Write,Read,Edit,Bash",
    outputFormat: "json",
    maxTurns: 10,
    sessionPersistence: false,
  },
  codex: {
    bypassApprovals: true,
  },
};

export function mergeConfig(
  overrides: Partial<PipelineConfig>
): PipelineConfig {
  return {
    claude: { ...DEFAULTS.claude, ...overrides.claude },
    codex: { ...DEFAULTS.codex, ...overrides.codex },
  };
}
```

**Regeln eingehalten**:
- Kein Interface, sondern `type` (AGENTS.md §2.1)
- Kein `*Factory`/`*Builder` (AGENTS.md §1.2)
- Funktionen statt Klassen (AGENTS.md §2.1)
- Datei bleibt unter 50 LOC
- Keine externe Config-Datei (AGENTS.md §1.5)

---

### Schritt 2: `src/pipeline.ts` — Config-Parameter akzeptieren

**Ziel**: `runPipeline` nimmt optional eine `PipelineConfig` entgegen. Ohne Angabe werden Defaults genutzt. Lokale Helper-Funktionen wie `buildClaudeArgs()` nutzen die Config statt Hardcodes.

**Technische Details**:

```ts
// pipeline.ts — Änderungen

import { DEFAULTS, type PipelineConfig } from "./defaults.js";

function buildClaudeArgs(config: PipelineConfig): string[] {
  const args = [
    "-p",
    "--allowedTools", config.claude.allowedTools,
    "--output-format", config.claude.outputFormat,
    "--max-turns", String(config.claude.maxTurns),
  ];
  if (!config.claude.sessionPersistence) {
    args.push("--no-session-persistence");
  }
  return args;
}

function buildCodexArgs(
  implPrompt: string,
  config: PipelineConfig
): string[] {
  const args = ["exec", implPrompt];
  if (config.codex.bypassApprovals) {
    args.push("--dangerously-bypass-approvals-and-sandbox");
  }
  return args;
}

export async function runPipeline(
  task: string,
  cwd: string,
  config: PipelineConfig = DEFAULTS   // <-- optional, abwärtskompatibel
): Promise<PipelineResult> {
  // ...bisherige Logik, aber buildClaudeArgs(config) statt buildClaudeArgs()
}
```

**Auswirkung**: Die Funktionssignatur ändert sich von `(task, cwd)` zu `(task, cwd, config?)`. Bestehende Aufrufe ohne Config funktionieren weiterhin.

**LOC-Auswirkung**: pipeline.ts bleibt bei ~130 LOC (Args-Logik wird etwas kürzer durch weniger Hardcodes).

---

### Schritt 3: `src/runCli.ts` — CLI-Flags und dynamische Version

**Ziel**:
1. VERSION aus `package.json` lesen statt Hardcode
2. Einfache CLI-Flags für `run`-Befehl akzeptieren (`--max-turns`, `--tools`)

**Technische Details**:

```ts
// runCli.ts — Änderungen

import { createRequire } from "node:module";
import { mergeConfig, DEFAULTS } from "./defaults.js";

// Version dynamisch aus package.json lesen
const require = createRequire(import.meta.url);
const { version: VERSION } = require("../package.json") as { version: string };

// Im "run" Branch: Flags parsen
if (command === "run") {
  const { task, overrides } = parseRunArgs(rest);
  // ...
  const config = mergeConfig(overrides);
  const pipelineResult = await runPipeline(task, process.cwd(), config);
}
```

**Flag-Parsing** (einfach, ohne externe Abhängigkeit):

```ts
type ParsedRunArgs = {
  task: string;
  overrides: Partial<PipelineConfig>;
};

function parseRunArgs(args: string[]): ParsedRunArgs {
  const overrides: Partial<PipelineConfig> = {};
  const taskParts: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--max-turns" && args[i + 1]) {
      overrides.claude = { ...DEFAULTS.claude, maxTurns: Number(args[++i]) };
    } else if (arg === "--tools" && args[i + 1]) {
      overrides.claude = { ...DEFAULTS.claude, allowedTools: args[++i]! };
    } else if (!arg.startsWith("--")) {
      taskParts.push(arg);
    }
  }

  return { task: taskParts.join(" ").trim(), overrides };
}
```

**Regeln eingehalten**:
- Kein externer Arg-Parser (kein neues Dependency — AGENTS.md §0.3 Proportionalität)
- `createRequire` ist Node.js built-in (kein neues Dependency)
- Datei bleibt unter 100 LOC

---

### Schritt 4: `src/prompt.ts` — Parametrisierbare Prompts

**Ziel**: Prompt-Funktionen erhalten optionale Parameter für Variationen, ohne die Default-Nutzung zu brechen.

**Technische Details**:

```ts
// prompt.ts — Änderungen

export type PlanPromptInput = {
  task: string;
  planPath: string;
  sections?: string[];  // Optional: Custom-Sektionen für den Plan
};

const DEFAULT_PLAN_SECTIONS = [
  "Ziel und Kontext",
  "Betroffene Dateien (lesen, aendern, erstellen)",
  "Schritt-fuer-Schritt Implementierung",
  "Technische Details pro Schritt",
  "Abnahmekriterien",
];

export function buildPlanPrompt(input: PlanPromptInput): string {
  const sections = input.sections ?? DEFAULT_PLAN_SECTIONS;
  return [
    "Erstelle einen detaillierten Entwicklungsplan fuer folgende Aufgabe:",
    "",
    "<aufgabe>",
    input.task,
    "</aufgabe>",
    "",
    `Schreibe den Plan als Markdown-Datei nach: ${input.planPath}`,
    "",
    "Der Plan soll enthalten:",
    ...sections.map((s) => `- ${s}`),
  ].join("\n");
}
```

**LOC-Auswirkung**: prompt.ts wächst von 35 auf ~45 LOC.

---

### Schritt 5: `src/runDir.ts` — Run-Konfiguration persistieren

**Ziel**: Bei jedem Run die verwendete Konfiguration als `config.json` im Run-Verzeichnis speichern. Dadurch wird jeder Run reproduzierbar.

**Technische Details**:

```ts
// runDir.ts — Änderungen

import { mkdirSync, writeFileSync } from "node:fs";

export type RunDir = {
  id: string;
  basePath: string;
  planPath: string;
  configPath: string;   // NEU
};

export function createRunDir(cwd: string): RunDir {
  const id = formatTimestampId();
  const basePath = resolve(cwd, ".agent", "run", id);
  const planPath = join(basePath, "plan.md");
  const configPath = join(basePath, "config.json");  // NEU

  mkdirSync(basePath, { recursive: true });

  return { id, basePath, planPath, configPath };
}
```

In `pipeline.ts` wird nach Erstellung des RunDir die Config geschrieben:

```ts
writeFileSync(runDir.configPath, JSON.stringify(config, null, 2));
```

**LOC-Auswirkung**: runDir.ts wächst von 34 auf ~38 LOC. pipeline.ts: +1 Zeile.

---

### Schritt 6: Tests anpassen

**Ziel**: Alle bestehenden Tests bleiben grün. Neue Tests für `defaults.ts` und die Config-Durchreichung.

**Betroffene Testdateien**:

#### `tests/defaults.test.ts` (NEU)
```ts
import { describe, expect, test } from "vitest";
import { DEFAULTS, mergeConfig } from "../src/defaults.js";

describe("defaults", () => {
  test("DEFAULTS hat erwartete Werte", () => {
    expect(DEFAULTS.claude.maxTurns).toBe(10);
    expect(DEFAULTS.claude.allowedTools).toBe("Write,Read,Edit,Bash");
  });

  test("mergeConfig überschreibt nur angegebene Werte", () => {
    const config = mergeConfig({ claude: { ...DEFAULTS.claude, maxTurns: 5 } });
    expect(config.claude.maxTurns).toBe(5);
    expect(config.claude.allowedTools).toBe("Write,Read,Edit,Bash");
    expect(config.codex.bypassApprovals).toBe(true);
  });
});
```

#### `tests/pipeline.test.ts` (ANPASSEN)
- Bestehende Tests funktionieren weiterhin (Config ist optional)
- Neuer Test: Pipeline mit Custom-Config verifiziert, dass die übergebenen Args stimmen

#### `tests/architecture/behavior.test.ts` (ANPASSEN)
- Bestehende Mocks funktionieren weiterhin (runPipeline-Signatur ist abwärtskompatibel)
- Kein Breaking Change

#### Architektur-Tests-Compliance prüfen
Nach Implementierung:
- `structure.test.ts`: Budget ≤ 15 Dateien → aktuell 6 + 1 neu = 7 ✓
- `dependencies.test.ts`: Max 5 Imports → prüfen dass `pipeline.ts` mit neuem Import bei ≤ 5 bleibt

---

### Schritt 7: Dokumentation (Help-Text aktualisieren)

**Ziel**: `devkit help` zeigt die neuen Flags.

**Technische Details** in `runCli.ts`:

```ts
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
    "  --tools <list>      Erlaubte Tools (default: Write,Read,Edit,Bash)",
  ].join("\n");
}
```

---

## Budget-Check nach Implementierung

| Metrik | Limit | Vorher | Nachher | Status |
|--------|-------|--------|---------|--------|
| Source-Dateien | ≤ 15 | 6 | 7 (+defaults.ts) | ✓ |
| Max LOC/Datei | ≤ 300 | 128 (pipeline.ts) | ~135 (pipeline.ts) | ✓ |
| Imports pro Datei | ≤ 5 | max 4 (pipeline.ts) | max 5 (pipeline.ts) | ✓ |
| Abstraktionstiefe | ≤ 3 | 3 (main→runCli→runPipeline→runSubprocess) | 3 (unverändert) | ✓ |
| Klassen | nur bei Bedarf | 0 | 0 | ✓ |
| Externe Dependencies | 0 runtime | 0 | 0 | ✓ |
| Test-Dateien | (kein Limit) | 9 | 10 (+defaults.test.ts) | ✓ |

---

## Implementierungsreihenfolge

```
1. src/defaults.ts erstellen          ← Basis, keine Abhängigkeiten
2. tests/defaults.test.ts erstellen   ← Tests direkt mitstarten
3. src/pipeline.ts anpassen           ← Config annehmen, Args daraus bauen
4. src/runDir.ts anpassen             ← configPath hinzufügen
5. src/prompt.ts anpassen             ← Optionale sections
6. src/runCli.ts anpassen             ← Flags parsen, Version dynamisch, Help-Text
7. Tests anpassen & erweitern         ← pipeline.test.ts, behavior.test.ts
8. npm run check                      ← Alle Tests grün, Typecheck OK
```

---

## Abnahmekriterien

### Funktional
- [ ] `devkit run "Aufgabe"` funktioniert wie bisher (abwärtskompatibel)
- [ ] `devkit run "Aufgabe" --max-turns 5` setzt Claude-max-turns auf 5
- [ ] `devkit run "Aufgabe" --tools "Read,Write"` setzt erlaubte Tools
- [ ] `devkit version` zeigt die Version aus `package.json` (keine separate Konstante)
- [ ] `devkit help` zeigt die neuen Optionen
- [ ] Jeder Run erzeugt eine `config.json` im Run-Verzeichnis

### Architektur
- [ ] `npm run check` ist grün (alle Tests + Typecheck)
- [ ] Alle Architektur-Tests bestehen (Budget, Imports, keine verbotenen Patterns)
- [ ] Keine neuen externen Runtime-Dependencies
- [ ] Keine Klassen, keine Interfaces
- [ ] Kein File über 300 LOC
- [ ] Max 5 Imports pro File
- [ ] Abstraktionstiefe bleibt bei ≤ 3

### Code-Qualität
- [ ] Alle konfigurierbaren Werte sind in `defaults.ts` zentral definiert
- [ ] `pipeline.ts` enthält keine hardcodierten Konfigurationswerte mehr
- [ ] Types sind sauber exportiert und an allen Stellen genutzt
- [ ] Bestehende Tests brechen nicht (Signatur-Änderungen sind abwärtskompatibel)

---

## Risiken und Gegenmaßnahmen

| Risiko | Wahrscheinlichkeit | Gegenmaßnahme |
|--------|-------------------|---------------|
| Import-Budget in pipeline.ts überschritten | Mittel | defaults.ts exportiert alles aus einer Datei; ggf. prompt-Import in runCli ziehen |
| `createRequire` für package.json liest falschen Pfad nach Build | Niedrig | Relative Pfade testen: `../package.json` relativ zu `dist/` → korrekt, da package.json im Root liegt |
| CLI-Arg-Parser wird zu komplex | Niedrig | Nur 2 Flags. Bei > 5 Flags: externe Lib erwägen (dann Runtime-Dep) |
| Config-Persistierung bläht Runs auf | Niedrig | config.json ist < 200 Bytes, vernachlässigbar |
