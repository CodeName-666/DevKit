# DevKit CLI

DevKit ist eine CLI fuer einen agentischen Entwicklungs-Workflow mit getrennten Phasen fuer Planung, Implementierung und optionales Review.
Standard-Setup:
- Planner: Claude CLI
- Implementer: Codex CLI
- Reviewer: Claude CLI

## Features (aktuell implementiert)

- Run-Pipeline: `run` (Plan + Implementierung, optional Review)
- Getrennte Phasen: `plan`, `implement`, `replan`
- Review-Phase mit optionalem Auto-Fix (`--review`, `--auto-fix`)
- Einheitliche Progress-Ausgabe: kompakt standardmaessig, roh mit `--verbose`
- Run-Historie und Re-Execution (`history`, `show`, `retry`, `diff`)
- Kontext-Injektion fuer Planung (`--context`)
- Plan-Templates (`--template bugfix|feature|refactor`)
- Scope-Restriktionen fuer Implementierung (`--scope`, `--strict-scope`)
- Dry-Run Preview (`--dry-run`)
- Rollback auf Pre-Run Commit (`rollback`, optional `--force`)
- Batch-Ausfuehrung mehrerer Tasks (`batch <config.yaml>`)
- Interaktiver REPL-Modus (`interactive`)

## Voraussetzungen

- Node.js
- Installierte CLIs im `PATH`: `claude`, `codex`

## Installation und Start

```bash
npm install
npm run build
npm link
devkit help
```

Alternativ direkt ohne globale Verlinkung:

```bash
node dist/main.js help
```

## Schnellstart

Ein kompletter Run:

```bash
node dist/main.js run "Implementiere Feature X"
```

Nur planen:

```bash
node dist/main.js plan "Implementiere Feature X"
```

Bestehenden Plan umsetzen:

```bash
node dist/main.js implement 2026-03-05_10-12-00
```

## Command-Referenz

### `run <aufgabe>`

Fuehrt Plan + Implementierung aus. Optional mit Review.

Beispiele:

```bash
node dist/main.js run "Baue Auth Middleware"
node dist/main.js run "Baue Auth Middleware" --review
node dist/main.js run "Baue Auth Middleware" --review --auto-fix
node dist/main.js run "Baue Auth Middleware" --dry-run
```

Optionen fuer `run`:

- `--tools <list>`: Tool-Liste fuer den Planner, z. B. `Write,Read,Edit,Bash`
- `--planner <claude|codex>`: Planner-Agent setzen
- `--planner-model <model>`: Planner-Modell ueberschreiben
- `--implementer <claude|codex>`: Implementer-Agent setzen
- `--implementer-model <model>`: Implementer-Modell ueberschreiben
- `--review`: Fuehrt nach der Implementierung eine Review-Phase aus
- `--auto-fix`: Bei fehlgeschlagenem Review bis zu 2 weitere Implementierungsversuche (insgesamt max. 3)
- `--verbose`: Zeigt den vollstaendigen Streaming-Output der Agents
- `--context <pfad>`: Dateien/Ordner/Glob als zusaetzlicher Planungskontext (mehrfach nutzbar)
- `--template <name>`: Template aus `config/templates/<name>.yaml`
- `--scope <pfad>`: Erlaubte Zielpfade fuer Implementierungs-Aenderungen (mehrfach nutzbar)
- `--strict-scope`: Bei Scope-Verletzung Run sofort als Fehler beenden
- `--dry-run`: Zeigt Prompt/Config/Command, startet keine Agents

### `plan <aufgabe>`

Fuehrt nur die Planungsphase aus und erzeugt `plan.md` im Run-Verzeichnis.

Beispiele:

```bash
node dist/main.js plan "Refactore die API Struktur"
node dist/main.js plan "Refactore die API Struktur" --context src/api
node dist/main.js plan "Refactore die API Struktur" --template refactor
```

Unterstuetzt dieselben Input-bezogenen Optionen wie `run`:

- `--context <pfad>`
- `--template <name>`
- `--dry-run`
- Agent/Modell-Overrides (`--planner`, `--planner-model`, ...)

### `implement <run-id>`

Setzt einen existierenden Plan (`plan.md`) fuer die angegebene Run-ID um.

Beispiele:

```bash
node dist/main.js implement 2026-03-05_10-12-00
node dist/main.js implement 2026-03-05_10-12-00 --scope src/api --strict-scope
node dist/main.js implement 2026-03-05_10-12-00 --verbose
```

Optionen:

- `--scope <pfad>` (mehrfach)
- `--strict-scope`
- `--verbose`

### `replan <run-id> [--feedback "..."]`

Ueberarbeitet einen bestehenden Plan fuer eine Run-ID.

Beispiel:

```bash
node dist/main.js replan 2026-03-05_10-12-00 --feedback "Bitte Teststrategie praezisieren"
node dist/main.js replan 2026-03-05_10-12-00 --feedback "Bitte Teststrategie praezisieren" --verbose
```

### `history [--limit N]`

Zeigt vergangene Runs aus dem Manifest.

Beispiel:

```bash
node dist/main.js history
node dist/main.js history --limit 50
```

### `show <run-id>`

Zeigt Run-Metadaten, Plan-Inhalt und gespeicherte Config.

```bash
node dist/main.js show 2026-03-05_10-12-00
```

### `retry <run-id>`

Fuehrt denselben Task erneut aus. Nutzt, falls vorhanden, die im Run gespeicherte `config.json`.

```bash
node dist/main.js retry 2026-03-05_10-12-00
```

### `diff <run-id>`

Zeigt den Git-Diff fuer den Run-Bereich (`gitCommitBefore..gitCommitAfter`, falls vorhanden).

```bash
node dist/main.js diff 2026-03-05_10-12-00
```

### `rollback <run-id> [--force]`

Setzt auf den vor dem Run gespeicherten Commit zurueck (`git reset --hard <commit>`).

```bash
node dist/main.js rollback 2026-03-05_10-12-00
node dist/main.js rollback 2026-03-05_10-12-00 --force
```

Hinweis:

- Ohne `--force` fragt die CLI nach Bestaetigung.
- Bei vorhandenen lokalen Aenderungen wird eine Warnung ausgegeben.

### `batch <config.yaml>`

Fuehrt mehrere Tasks sequentiell aus.

```bash
node dist/main.js batch tasks.yaml
```

Beispiel fuer `tasks.yaml`:

```yaml
tasks:
  - "Auth Middleware implementieren"
  - "Rate Limiter ergaenzen"
stopOnError: true
```

### `interactive`

Startet den interaktiven REPL-Modus.

```bash
node dist/main.js interactive
```

Wichtige Kommandos im REPL:

- `plan "<task>"`
- `implement [run-id]`
- `review [run-id]`
- `show [run-id]`
- `edit [run-id]`
- `status`
- `set verbose [on|off]`
- `diff [run-id]`
- `history`
- `help`
- `exit`

## Run-Artefakte und Dateien

Pro Run wird unter `.agent/run/<run-id>/` gespeichert:

- `plan.md`
- `config.json`
- `planner.stdout`
- `planner.stderr`
- `implementer.stdout`
- `implementer.stderr`

Manifest-Datei:

- `.agent/manifest.json`

## Konfiguration

Statische Konfiguration liegt unter `config/`:

- `config/defaults.yaml`: Rollen- und Agent-Defaults (planner/implementer/reviewer)
- `config/messages.yaml`: CLI- und Statusmeldungen
- `config/paths.yaml`: Run-Verzeichnisstruktur und Dateinamen
- `config/prompts/plan.yaml`: Prompt-Template fuer Planung
- `config/prompts/impl.yaml`: Prompt-Template fuer Implementierung
- `config/prompts/review.yaml`: Prompt-Template fuer Review
- `config/templates/*.yaml`: Plan-Templates (bugfix/feature/refactor)

## Template-Syntax

YAML-Templates unterstuetzen:

- `{{name}}` fuer einfache Werte
- `{{obj.prop}}` fuer verschachtelte Werte
- `{{#items}} ... {{/items}}` fuer Array-Sektionen
- `{{.}}` fuer das aktuelle Array-Element

## Entwicklung

- `npm run build` erstellt `dist/`
- `npm run test` fuehrt Unit-Tests aus
- `npm run typecheck` fuehrt TypeScript-Checks aus
- `npm run check` = Tests + Typecheck
- `npm run docs` aktualisiert API-Doku
