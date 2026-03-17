# DevKit Feature Plan

Dieses Dokument beschreibt geplante Features fuer DevKit, unterteilt in drei
Kategorien: Workflow-Features, Integrations-Features und Infrastruktur-Features.

---

## Status-Legende

| Status      | Bedeutung                        |
|-------------|----------------------------------|
| `fertig`    | Feature abgeschlossen            |
| `in arbeit` | Implementierung laeuft           |
| `geplant`   | Feature definiert, nicht begonnen |
| `verworfen` | Feature nicht mehr relevant       |

---

## Uebersicht

| #    | Feature                          | Kategorie      | Prioritaet | Status      |
|------|----------------------------------|----------------|------------|-------------|
| 1.1  | Mehrstufige Pipeline             | Workflow        | hoch       | `fertig`    |
| 1.2  | Review-Phase                     | Workflow        | hoch       | `fertig`    |
| 1.3  | Run-History und Wiederholen      | Workflow        | hoch       | `fertig`    |
| 1.4  | Kontext-Dateien                  | Workflow        | mittel     | `fertig`    |
| 1.5  | Plan-Templates und Presets       | Workflow        | mittel     | `fertig`    |
| 1.6  | Batch-Modus                      | Workflow        | niedrig    | `fertig`    |
| 1.7  | Dry-Run / Preview-Modus          | Workflow        | niedrig    | `fertig`    |
| 1.8  | Rollback                         | Workflow        | niedrig    | `fertig`    |
| 1.9  | Scope-Eingrenzung                | Workflow        | niedrig    | `fertig`    |
| 1.10 | Interaktiver Modus               | Workflow        | niedrig    | `fertig`    |
| 1.11 | Structured Mode + Parallel       | Workflow        | hoch       | `fertig`    |
| 1.12 | Resume Command                   | Workflow        | hoch       | `fertig`    |
| 2.1  | MCP-Client-Integration           | Integration     | hoch       | `geplant`   |
| 2.2  | DevKit als MCP-Server            | Integration     | hoch       | `geplant`   |
| 2.3  | GitHub Actions / CI-Integration  | Integration     | mittel     | `geplant`   |
| 2.4  | LSP-Server                       | Integration     | mittel     | `verworfen` |
| 2.5  | VSCode Extension                 | Integration     | mittel     | `verworfen` |
| 2.6  | A2A-Protokoll                    | Integration     | niedrig    | `verworfen` |
| 2.7  | Custom Agents                    | Integration     | mittel     | `geplant`   |
| 3.1  | OpenTelemetry / Observability    | Infrastruktur   | mittel     | `geplant`   |
| 3.2  | Plugin-System                    | Infrastruktur   | mittel     | `verworfen` |
| 3.3  | RAG-Anbindung                    | Infrastruktur   | niedrig    | `geplant`   |
| 3.4  | Agent SDK Orchestrierung         | Infrastruktur   | niedrig    | `geplant`   |

**Fertig:** 13 | **Geplant:** 6 | **Verworfen:** 4

---

## 1. Workflow-Features

Features die den taeglichen Nutzungsablauf verbessern.

### 1.1 Mehrstufige Pipeline (plan / implement getrennt)

**Status:** `fertig`
**Prioritaet:** hoch

Die Pipeline wird in einzeln ausfuehrbare Schritte aufgeteilt:

| Command                      | Funktion                                  |
|------------------------------|-------------------------------------------|
| `devkit plan "<task>"`       | Nur Planungsphase ausfuehren              |
| `devkit implement <run-id>`  | Bestehenden Plan umsetzen                 |
| `devkit replan <run-id>`     | Plan ueberarbeiten (mit Feedback)         |

**Nutzen:** User erhaelt Kontrolle zwischen den Phasen. Plan lesen, anpassen,
dann erst umsetzen.

---

### 1.2 Review-Phase als dritte Pipeline-Stufe

**Status:** `fertig`
**Prioritaet:** hoch

Nach der Implementierung automatisch einen Review-Agent laufen lassen:

```
devkit run "<task>" --review
```

- Vergleicht `git diff` gegen die Abnahmekriterien im Plan
- Strukturiertes Review-Ergebnis (pass/fail pro Kriterium)
- Auto-Fix-Loop in pipeline.ts bei Fehlern

---

### 1.3 Run-History und Wiederholen

**Status:** `fertig`
**Prioritaet:** hoch

| Command                  | Funktion                               |
|--------------------------|----------------------------------------|
| `devkit history`         | Alle bisherigen Runs mit Status        |
| `devkit show <run-id>`   | Plan, Config und Ergebnis anzeigen     |
| `devkit retry <run-id>`  | Gescheiterten Run wiederholen          |
| `devkit diff <run-id>`   | Git-Diff des Runs anzeigen             |

---

### 1.4 Kontext-Dateien mitgeben

**Status:** `fertig`
**Prioritaet:** mittel

```
devkit run "<task>" --context src/auth/ --context docs/api-spec.md
```

- Uebergibt gezielt Dateien/Ordner als Kontext an den Planner
- Planner erhaelt domaenenspezifisches Wissen
- Verhindert blindes Raten ueber relevanten Code

---

### 1.5 Plan-Templates und Presets

**Status:** `fertig`
**Prioritaet:** mittel

```
devkit run "<task>" --template bugfix
devkit run "<task>" --template feature
devkit run "<task>" --template refactor
```

- Vordefinierte Plan-Strukturen fuer verschiedene Task-Typen
- Templates in `config/templates/` (bugfix.yaml, feature.yaml, refactor.yaml)

---

### 1.6 Multi-Task-Pipeline (Batch-Modus)

**Status:** `fertig`
**Prioritaet:** niedrig

```
devkit batch tasks.yaml
```

- Mehrere Tasks sequenziell ausfuehren
- Jeder Task baut auf dem Git-State des vorherigen auf
- stopOnError-Support

---

### 1.7 Dry-Run / Preview-Modus

**Status:** `fertig`
**Prioritaet:** niedrig

```
devkit run "<task>" --dry-run
```

- Fuehrt nur die Planungsphase aus, startet keinen Implementer
- Debugging der Prompt-Generierung und Config-Aufloesung

---

### 1.8 Rollback

**Status:** `fertig`
**Prioritaet:** niedrig

```
devkit rollback <run-id>
```

- Macht Aenderungen eines Runs rueckgaengig
- Basierend auf gespeichertem Git-State vor dem Run
- `--force` Flag fuer Rollback ohne Bestaetigung

---

### 1.9 Scope-Eingrenzung

**Status:** `fertig`
**Prioritaet:** niedrig

```
devkit run "<task>" --scope src/api/ --scope src/models/
devkit run "<task>" --strict-scope
```

- Beschraenkt den Implementer auf bestimmte Verzeichnisse
- Scope-Violation-Check mit Fehlermeldung bei Verstoessen
- `--strict-scope` fuer striktes Enforcement

---

### 1.10 Interaktiver Modus

**Status:** `fertig`
**Prioritaet:** niedrig

```
devkit interactive
```

- TUI-Modus mit Session-Kontext ueber `src/tui.ts`
- Task eingeben, Plan sehen, bestaetigen, implementieren, naechster Task

---

### 1.11 Structured Mode + Parallele Task-Ausfuehrung

**Status:** `fertig`
**Prioritaet:** hoch

```
devkit run "<task>" --structured --parallel --concurrency 3
```

- Structured Mode: refinement.json mit Task-Definitionen, DAG, Interface-Contracts
- Parallele Ausfuehrung ueber Git-Worktrees mit Wave-basiertem Scheduling
- Automatisches Merging der Patches + optionaler Typecheck pro Wave

---

### 1.12 Resume Command

**Status:** `fertig`
**Prioritaet:** hoch

```
devkit resume <run-id> [--concurrency <n>] [--skip-typecheck]
```

- Fehlgeschlagene, geskippte und pending Tasks fortsetzen
- Pre-Flight-Check: vorhandene Patches werden wiederverwendet statt teurer Rerun
- Already-Applied-Check: bereits gemergte Patches werden uebersprungen
- `--3way` Fallback bei Merge-Konflikten
- Guard gegen versehentliches `implement --parallel` auf bestehendem Run

---

## 2. Integrations-Features

Features die DevKit mit externen Systemen und Protokollen verbinden.

### 2.1 MCP-Client-Integration

**Status:** `geplant`
**Prioritaet:** hoch

DevKit als MCP-Client, der externe MCP-Server anzapft und deren Tools dem
Planner/Implementer bereitstellt.

```yaml
# config/defaults.yaml
mcp:
  servers:
    - name: filesystem
      command: "npx @anthropic/mcp-server-filesystem /path/to/project"
    - name: github
      command: "npx @anthropic/mcp-server-github"
```

- Planner bekommt Zugriff auf DB-Schemas, GitHub-Issues, Dateisysteme
- Beliebige MCP-Server anschliessbar
- Aktuell nur Wildcard-Referenz (`mcp__*` in allowedTools), keine eigene Client-Implementierung

---

### 2.2 DevKit als MCP-Server

**Status:** `geplant`
**Prioritaet:** hoch

DevKit exponiert seine Funktionalitaet als MCP-Server:

```
npx devkit serve --mcp
```

Exponierte Tools:
- `devkit_plan` — Plan erstellen
- `devkit_implement` — Plan umsetzen
- `devkit_history` — Runs abfragen
- `devkit_show` — Run-Details abrufen

**Nutzen:** DevKit wird Teil eines groesseren Agent-Oekosystems. Claude Desktop,
Cursor oder Continue.dev koennen DevKit-Runs triggern.

---

### 2.3 GitHub Actions / CI-Integration

**Status:** `geplant`
**Prioritaet:** mittel

```yaml
- uses: your-org/devkit-action@v1
  with:
    task: "Implementiere das Feature aus Issue #42"
    planner: claude
    implementer: codex
    auto-pr: true
```

- Liest Task aus GitHub Issue
- Erstellt automatisch Branch + PR mit Aenderungen
- Postet Plan als PR-Comment

---

### 2.4 LSP-Server (Language Server Protocol)

**Status:** `verworfen`

Ueberschneidung mit MCP-Server (2.2). MCP ist das passendere Protokoll fuer
Agent-Tool-Integration. LSP ist fuer Sprach-Features (Autocomplete, Diagnostics)
gedacht, nicht fuer Agent-Orchestrierung.

---

### 2.5 VSCode Extension

**Status:** `verworfen`

CLI-First-Ansatz hat sich bewaehrt. Eine dedizierte Extension waere hoher
Wartungsaufwand fuer begrenzten Mehrwert. Stattdessen: MCP-Server (2.2) als
universelle IDE-Integration.

---

### 2.6 A2A-Protokoll (Agent-to-Agent)

**Status:** `verworfen`

Das Protokoll hat sich nicht durchgesetzt. MCP deckt den relevanten Use Case
(Tool-Zugriff) ab. Agent-Koordination laeuft ueber die bestehende
Wave/DAG-Architektur.

---

### 2.7 Custom Agents

**Status:** `geplant`
**Prioritaet:** mittel

Beliebige CLI-Tools als Agent registrierbar:

```yaml
agentPresets:
  aider:
    type: custom
    command: "aider --yes"
    inputMode: stdin
```

```
devkit run "<task>" --implementer aider
```

- Aktuell nur `claude` und `codex` als Agent-Typen unterstuetzt
- Custom-Agent-Framework wuerde DevKit agent-agnostisch machen

---

## 3. Infrastruktur-Features

Features die Monitoring, Erweiterbarkeit und Datenanbindung betreffen.

### 3.1 OpenTelemetry / Observability

**Status:** `geplant`
**Prioritaet:** mittel

```yaml
telemetry:
  exporter: otlp
  endpoint: "http://localhost:4317"
  serviceName: devkit
```

- Jeder Run als Trace mit Spans (plan, implement, review)
- Token-Verbrauch, Laufzeiten, Fehlerraten pro Agent
- Cost-Tracking: API-Credit-Verbrauch pro Run

---

### 3.2 Plugin-System

**Status:** `verworfen`

Overengineering fuer den aktuellen Scope. Die bestehenden Flags (`--review`,
`--scope`, `--template`, `--context`) decken die gaengigen Anpassungen ab.
Post-Implement-Hooks (Linting, Tests) sind besser ueber CI oder
MCP-Tools loesbar.

---

### 3.3 RAG-Anbindung (Retrieval-Augmented Generation)

**Status:** `geplant`
**Prioritaet:** niedrig

```
devkit index              # Codebase indexieren
devkit run "<task>"       # Nutzt automatisch den Index
```

- Vektor-Index der Codebase (lokales Embedding oder API)
- Planner bekommt automatisch relevante Code-Snippets zum Task

---

### 3.4 Multi-Agent-Orchestrierung mit Anthropic Agent SDK

**Status:** `geplant`
**Prioritaet:** niedrig

- Agents laufen in-process statt als CLI-Subprocesse
- Direkte Tool-Weitergabe zwischen Agents
- Guenstigere Modelle fuer einfache Phasen
- Prompt-Caching, Structured Output

---

## Roadmap

### Phase 1 — Grundlagen (abgeschlossen)

| Feature                         | Status   |
|---------------------------------|----------|
| Mehrstufige Pipeline            | `fertig` |
| Review-Phase                    | `fertig` |
| Run-History                     | `fertig` |
| Kontext-Dateien                 | `fertig` |
| Plan-Templates                  | `fertig` |
| Structured Mode + Parallel      | `fertig` |
| Resume Command                  | `fertig` |

### Phase 2 — Erweiterung (naechste Schritte)

| Feature                         | Status    |
|---------------------------------|-----------|
| MCP-Client                      | `geplant` |
| MCP-Server                      | `geplant` |
| Custom Agents                   | `geplant` |
| GitHub Actions                  | `geplant` |
| OpenTelemetry                   | `geplant` |

### Phase 3 — Zukunft

| Feature                         | Status    |
|---------------------------------|-----------|
| RAG-Anbindung                   | `geplant` |
| Agent SDK Orchestrierung        | `geplant` |
