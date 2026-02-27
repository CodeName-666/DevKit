# Entwicklungsplan: DevKit – Sequentielle CLI-Pipeline

## Ueberblick

DevKit ist eine schlanke CLI, die zwei installierte Tools (Claude Code + Codex CLI)
als Subprocesse orchestriert. Claude Code erstellt einen Entwicklungsplan als
Markdown-Datei, Codex CLI liest diesen Plan und setzt ihn um. Keine direkte
Agent-zu-Agent-Kommunikation – die `plan.md` auf dem Dateisystem ist die einzige
Schnittstelle.

```
User → devkit run "Aufgabe"
         → .agent/run/<timestamp>/ erstellen
         → claude -p "..." → schreibt plan.md
         → codex exec "..." → liest plan.md, implementiert
         → Ergebnis melden
```

## Ist-Zustand

- 2 Source-Dateien: `main.ts` (Einstiegspunkt), `runCli.ts` (CLI-Parsing)
- 3 Kommandos: `help`, `version`, `hello`
- Architektur-Tests existieren (Behavior-Tests geskippt, Struktur-Tests aktiv)
- CI-Pipeline laeuft (`npm run check`)

## Ziel-Zustand

- 6 Source-Dateien, ~260 LOC gesamt
- `devkit run "Aufgabe"` startet die komplette Pipeline
- Claude Code und Codex CLI werden als Subprocesse gestartet
- Plan wird als `.agent/run/<timestamp>/plan.md` persistiert
- Bei Fehler: sofortiger Abbruch, keine Retries

---

## Phase 1: Run-Verzeichnis (`runDir.ts`)

### Ziel
Zuverlaessige Erstellung und Verwaltung des Run-Verzeichnisses.

### Datei: `src/runDir.ts`

### Types

```ts
type RunDir = {
  id: string;           // Timestamp-ID, z.B. "2026-02-27_14-30-05"
  basePath: string;     // Absoluter Pfad zu .agent/run/<id>/
  planPath: string;     // Absoluter Pfad zu .agent/run/<id>/plan.md
};
```

### Funktionen

**`createRunDir(cwd: string): RunDir`**
- Generiert Timestamp-ID im Format `YYYY-MM-DD_HH-mm-ss`
- Erstellt Verzeichnisstruktur: `<cwd>/.agent/run/<id>/`
- Nutzt `fs.mkdirSync` mit `{ recursive: true }`
- Gibt `RunDir` Objekt mit allen Pfaden zurueck

**`formatTimestampId(): string`**
- Erzeugt ID aus `new Date()` im Format `YYYY-MM-DD_HH-mm-ss`
- Reine Funktion, keine Seiteneffekte

### Verzeichnisstruktur

```
<cwd>/
  .agent/
    run/
      2026-02-27_14-30-05/
        plan.md              ← wird von Claude Code geschrieben
```

### Tests: `tests/runDir.test.ts`

```
test: createRunDir erstellt .agent/run/<id>/ Verzeichnis
test: createRunDir gibt korrekte Pfade zurueck
test: formatTimestampId hat korrektes Format YYYY-MM-DD_HH-mm-ss
test: planPath endet auf plan.md
test: mehrere Aufrufe erzeugen unterschiedliche IDs (zeitversetzt)
```

### Abnahmekriterien
- Verzeichnis wird physisch erstellt
- Alle Pfade sind absolut
- Timestamp-Format ist konsistent und sortierbar

---

## Phase 2: Subprocess-Spawning (`subprocess.ts`)

### Ziel
Generischer Wrapper um `child_process.spawn` fuer das Starten von CLI-Tools
als Subprocess mit Exit-Code Handling.

### Datei: `src/subprocess.ts`

### Types

```ts
type SubprocessResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

type SubprocessOptions = {
  command: string;       // z.B. "claude"
  args: string[];        // z.B. ["-p", "...", "--output-format", "json"]
  cwd: string;           // Arbeitsverzeichnis fuer den Subprocess
};
```

### Funktionen

**`runSubprocess(options: SubprocessOptions): Promise<SubprocessResult>`**
- Spawnt den Prozess via `child_process.spawn`
- Sammelt stdout und stderr als Strings
- Resolved mit `SubprocessResult` wenn der Prozess beendet ist
- Rejected NICHT bei Exit-Code != 0 (Caller entscheidet ueber Fehlerbehandlung)
- Kein Timeout (CLIs koennen lange laufen)

### Implementierungsdetails
- Nutzt `spawn` statt `exec` (kein Buffer-Limit)
- Encoding: `utf-8` fuer stdout/stderr
- Kein Shell-Modus (`shell: false`) fuer Sicherheit
- stdout und stderr werden in Variablen gesammelt (kein Streaming an User)

### Tests: `tests/subprocess.test.ts`

```
test: fuehrt einfachen Befehl aus und gibt stdout zurueck
test: gibt Exit-Code korrekt zurueck (Erfolg)
test: gibt Exit-Code korrekt zurueck (Fehler)
test: setzt cwd korrekt fuer den Subprocess
test: sammelt stderr bei Fehler
```

### Abnahmekriterien
- Beliebige CLI-Tools koennen als Subprocess gestartet werden
- Exit-Code wird zuverlaessig zurueckgegeben
- stdout/stderr werden vollstaendig gesammelt

---

## Phase 3: Prompt-Konstruktion (`prompt.ts`)

### Ziel
Konstruktion der Prompts fuer Claude Code (Plan-Phase) und Codex CLI
(Implementierungs-Phase). Die Prompts sind das Herzstück – sie bestimmen
die Qualitaet des Plans und der Implementierung.

### Datei: `src/prompt.ts`

### Types

```ts
type PlanPromptInput = {
  task: string;          // User-Aufgabe, z.B. "Implementiere Login mit JWT"
  planPath: string;      // Absoluter Pfad wo plan.md geschrieben werden soll
};

type ImplPromptInput = {
  planPath: string;      // Absoluter Pfad zur plan.md
};
```

### Funktionen

**`buildPlanPrompt(input: PlanPromptInput): string`**
- Konstruiert den Prompt fuer Claude Code
- Enthaelt: Aufgabenbeschreibung, Zieldatei-Pfad, Format-Vorgaben
- Der Prompt weist Claude Code an, einen detaillierten Entwicklungsplan
  als Markdown zu schreiben und nach `planPath` zu speichern

Prompt-Inhalt (Kern):
```
Erstelle einen detaillierten Entwicklungsplan fuer folgende Aufgabe:

<aufgabe>
{task}
</aufgabe>

Schreibe den Plan als Markdown-Datei nach: {planPath}

Der Plan soll enthalten:
- Ziel und Kontext
- Betroffene Dateien (lesen, aendern, erstellen)
- Schritt-fuer-Schritt Implementierung
- Technische Details pro Schritt
- Abnahmekriterien
```

**`buildImplPrompt(input: ImplPromptInput): string`**
- Konstruiert den Prompt fuer Codex CLI
- Verweist auf die plan.md als alleinige Arbeitsanweisung

Prompt-Inhalt (Kern):
```
Lies den Entwicklungsplan in {planPath} und setze ihn vollstaendig um.
Halte dich exakt an die Schritte im Plan.
```

### Tests: `tests/prompt.test.ts`

```
test: buildPlanPrompt enthaelt die User-Aufgabe
test: buildPlanPrompt enthaelt den planPath
test: buildImplPrompt enthaelt den planPath
test: Prompts sind nicht leer
```

### Abnahmekriterien
- Prompts enthalten alle notwendigen Informationen
- Pfade werden korrekt eingesetzt
- Keine hartcodierten Pfade in den Prompts

---

## Phase 4: Pipeline (`pipeline.ts`)

### Ziel
Zusammenfuehrung aller Komponenten zur sequentiellen Pipeline:
Verzeichnis erstellen → Claude Code starten → plan.md pruefen → Codex starten.

### Datei: `src/pipeline.ts`

### Types

```ts
type PipelineResult = {
  success: boolean;
  runId: string;         // Timestamp-ID
  planPath: string;      // Pfad zur erstellten plan.md
  error?: string;        // Fehlermeldung bei Abbruch
};
```

### Funktionen

**`runPipeline(task: string, cwd: string): Promise<PipelineResult>`**
- Orchestriert die komplette Sequenz
- Ablauf:
  1. `createRunDir(cwd)` → RunDir
  2. `buildPlanPrompt({ task, planPath })` → Prompt
  3. `runSubprocess({ command: "claude", args: [...], cwd })` → Result
  4. Exit-Code pruefen: bei != 0 → sofort return mit Fehler
  5. `fs.existsSync(planPath)` pruefen: falls nicht → return mit Fehler
  6. `buildImplPrompt({ planPath })` → Prompt
  7. `runSubprocess({ command: "codex", args: [...], cwd })` → Result
  8. Exit-Code pruefen: bei != 0 → return mit Fehler
  9. Return: `{ success: true, runId, planPath }`

### Claude Code Subprocess-Aufruf

```ts
runSubprocess({
  command: "claude",
  args: [
    "-p", planPrompt,
    "--allowedTools", "Write,Read,Edit,Bash",
    "--output-format", "json",
    "--max-turns", "10",
    "--no-session-persistence"
  ],
  cwd
});
```

### Codex CLI Subprocess-Aufruf

```ts
runSubprocess({
  command: "codex",
  args: [
    "exec", implPrompt,
    "--dangerously-bypass-approvals-and-sandbox"
  ],
  cwd
});
```

### Fehlerbehandlung
- Kein Retry bei Fehler – sofortiger Abbruch
- Fehlermeldung enthaelt: welcher Schritt fehlschlug, Exit-Code, stderr
- Run-Verzeichnis bleibt bestehen (fuer Debugging)

### Tests: `tests/pipeline.test.ts`

```
test: runPipeline erstellt Run-Verzeichnis
test: runPipeline bricht ab wenn Claude Code fehlschlaegt (Exit != 0)
test: runPipeline bricht ab wenn plan.md nicht existiert nach Claude Code
test: runPipeline bricht ab wenn Codex fehlschlaegt (Exit != 0)
test: runPipeline gibt success=true bei erfolgreichem Durchlauf
test: runPipeline gibt korrekten runId und planPath zurueck
```

Hinweis: Pipeline-Tests muessen die Subprocesse mocken (kein echtes
Claude/Codex in Tests). Vitest `vi.mock` auf `subprocess.ts`.

### Abnahmekriterien
- Kompletter Happy-Path funktioniert end-to-end
- Jeder Fehlerpunkt fuehrt zu sauberem Abbruch mit Fehlermeldung
- Keine haengenden Subprocesse bei Fehler

---

## Phase 5: CLI-Erweiterung (`runCli.ts`)

### Ziel
Neues `run` Kommando in die bestehende CLI einbauen. Entfernung des
`hello`-Platzhalter-Kommandos.

### Datei: `src/runCli.ts` (bestehend, erweitern)

### Neues Kommando

```
devkit run "Implementiere Feature X"
```

### Aenderungen an `runCli`

- `runCli` wird `async` (weil `runPipeline` async ist)
- `main.ts` muss entsprechend angepasst werden (await)
- Neuer Command-Branch fuer `run`:
  - Prueft ob Aufgabentext vorhanden (`rest.join(" ")`)
  - Falls leer: Fehlermeldung "Aufgabe fehlt"
  - Ruft `runPipeline(task, process.cwd())` auf
  - Gibt Ergebnis aus (Erfolg: Run-ID + Plan-Pfad, Fehler: Fehlermeldung)
- `hello` Kommando entfernen (Platzhalter, nicht mehr noetig)
- Usage-Text aktualisieren

### Aktualisierter Usage-Text

```
Usage: devkit <command> [options]

Commands:
  run <aufgabe>         Plan erstellen und implementieren
  help                  Show this help
  version               Show CLI version
```

### Aenderungen an `main.ts`

```ts
// Vorher (synchron):
const result = runCli(args);
process.exitCode = result.code;

// Nachher (async):
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const result = await runCli(args);
  // ...
}
main();
```

### Aenderungen an `CliResult`

```ts
// Vorher:
export function runCli(args: string[]): CliResult

// Nachher:
export function runCli(args: string[]): Promise<CliResult>
```

Alle synchronen Pfade (help, version) geben `Promise.resolve(...)` zurueck.

### Tests: `tests/cli.test.ts` (bestehend, erweitern)

```
test: run ohne Aufgabe gibt Fehler
test: run mit Aufgabe ruft runPipeline auf (gemockt)
test: run zeigt Erfolg mit Run-ID und Plan-Pfad
test: run zeigt Fehlermeldung bei Pipeline-Fehler
test: help zeigt run-Kommando in Usage
test: hello-Kommando existiert nicht mehr → unknown command
```

### Abnahmekriterien
- `devkit run "..."` startet die Pipeline
- Fehlende Aufgabe wird abgefangen
- Bestehende Kommandos (help, version) funktionieren weiterhin
- Alle bestehenden Tests angepasst und gruen

---

## Phase 6: Tests und Architektur-Validierung

### Ziel
Alle Tests gruen, Architektur-Tests an neue Architektur anpassen,
Behavior-Tests aktivieren oder entfernen.

### Aufgaben

**6.1 Bestehende Tests anpassen**
- `tests/cli.test.ts`: Async-Anpassung, `hello`-Tests entfernen,
  `run`-Tests hinzufuegen

**6.2 Architektur-Tests aktualisieren**
- `tests/architecture/structure.test.ts`: Alle Tests muessen gruen sein
  mit 6 Source-Dateien
- `tests/architecture/dependencies.test.ts`: Import-Budget und
  Zyklus-Pruefung mit neuen Dateien

**6.3 Behavior-Tests entscheiden**
Die geskippten Behavior-Tests in `tests/architecture/behavior.test.ts`
beschreiben ein Event-driven System mit Conductor – das ist nicht mehr
die Architektur. Optionen:
- Entfernen (Architektur hat sich geaendert)
- Ersetzen durch Tests die die sequentielle Pipeline validieren:
  ```
  test: pipeline fuehrt claude vor codex aus (sequentiell)
  test: pipeline bricht bei fehler ab ohne codex zu starten
  test: plan.md ist einzige schnittstelle zwischen agenten
  ```

**6.4 CI pruefen**
- `npm run check` (= `npm test` + `tsc --noEmit`) muss gruen sein
- Keine neuen TypeScript-Fehler

### Abnahmekriterien
- `npm run check` ist gruen
- Alle Architektur-Constraints eingehalten (Budget, Imports, keine verbotenen Klassen)
- Keine geskippten Tests mehr

---

## Zusammenfassung

| Phase | Datei(en) | Abhaengigkeit | Geschaetzte LOC |
|-------|-----------|---------------|-----------------|
| 1 | `runDir.ts` | keine | ~30 |
| 2 | `subprocess.ts` | keine | ~60 |
| 3 | `prompt.ts` | keine | ~40 |
| 4 | `pipeline.ts` | Phase 1-3 | ~50 |
| 5 | `runCli.ts`, `main.ts` | Phase 4 | ~60 (delta) |
| 6 | Tests | Phase 5 | ~Tests only |

**Gesamt: 6 Source-Dateien, ~260 LOC, 6 von 15 Datei-Budget genutzt.**

Phase 1-3 sind unabhaengig und koennen parallel entwickelt werden.
Phase 4-6 sind sequentiell.
