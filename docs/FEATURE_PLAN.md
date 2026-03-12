# DevKit Feature Plan

Dieses Dokument beschreibt geplante Features fuer DevKit, unterteilt in drei
Kategorien: Workflow-Features, Integrations-Features und Infrastruktur-Features.

---

## Status-Legende

| Status      | Bedeutung                        |
|-------------|----------------------------------|
| `geplant`   | Feature definiert, nicht begonnen |
| `in arbeit` | Implementierung laeuft           |
| `fertig`    | Feature abgeschlossen            |
| `verworfen` | Feature nicht mehr relevant       |

---

## 1. Workflow-Features

Features die den taeglichen Nutzungsablauf verbessern.

### 1.1 Mehrstufige Pipeline (plan / implement getrennt)

**Status:** `geplant`
**Prioritaet:** hoch

Die Pipeline wird in einzeln ausfuehrbare Schritte aufgeteilt:

| Command                      | Funktion                                  |
|------------------------------|-------------------------------------------|
| `devkit plan "<task>"`       | Nur Planungsphase ausfuehren              |
| `devkit implement <run-id>`  | Bestehenden Plan umsetzen                 |
| `devkit replan <run-id>`     | Plan ueberarbeiten (mit Feedback)         |

**Nutzen:** User erhaelt Kontrolle zwischen den Phasen. Plan lesen, anpassen,
dann erst umsetzen.

**Betroffene Dateien:**
- `src/runCli.ts` — Neue Commands parsen
- `src/pipeline.ts` — Pipeline-Phasen einzeln ausfuehrbar machen
- `config/messages.yaml` — Neue Statusmeldungen

---

### 1.2 Review-Phase als dritte Pipeline-Stufe

**Status:** `geplant`
**Prioritaet:** hoch

Nach der Implementierung automatisch einen Review-Agent laufen lassen:

```
devkit run "<task>" --review
```

- Vergleicht `git diff` gegen die Abnahmekriterien im Plan
- Strukturiertes Review-Ergebnis (pass/fail pro Kriterium)
- Optional: automatischer Re-Run bei Fehlern (`--auto-fix`)

**Betroffene Dateien:**
- `src/pipeline.ts` — Dritte Phase einfuegen
- `config/prompts/` — Neues Prompt-Template `review.yaml`
- `config/defaults.yaml` — Review-Agent-Konfiguration

---

### 1.3 Run-History und Wiederholen

**Status:** `geplant`
**Prioritaet:** hoch

| Command                  | Funktion                               |
|--------------------------|----------------------------------------|
| `devkit history`         | Alle bisherigen Runs mit Status        |
| `devkit show <run-id>`   | Plan, Config und Ergebnis anzeigen     |
| `devkit retry <run-id>`  | Gescheiterten Run wiederholen          |
| `devkit diff <run-id>`   | Git-Diff des Runs anzeigen             |

**Betroffene Dateien:**
- `src/runCli.ts` — Neue Commands
- Neues Modul fuer Run-Manifest (JSON-Index aller Runs)
- `config/paths.yaml` — Manifest-Pfad

---

### 1.4 Kontext-Dateien mitgeben

**Status:** `geplant`
**Prioritaet:** mittel

```
devkit run "<task>" --context src/auth/ --context docs/api-spec.md
```

- Uebergibt gezielt Dateien/Ordner als Kontext an den Planner
- Planner erhaelt domaenenspezifisches Wissen
- Verhindert blindes Raten ueber relevanten Code

**Betroffene Dateien:**
- `src/runCli.ts` — Flag parsen
- `src/pipeline.ts` — Kontext an Planner-Prompt anhaengen
- `config/prompts/plan.yaml` — Kontext-Sektion im Template

---

### 1.5 Plan-Templates und Presets

**Status:** `geplant`
**Prioritaet:** mittel

```
devkit run "<task>" --template bugfix
devkit run "<task>" --template feature
devkit run "<task>" --template refactor
```

- Vordefinierte Plan-Strukturen fuer verschiedene Task-Typen
- Eigene Sektionen, Abnahmekriterien und Prompt-Anweisungen je Template
- User kann eigene Templates in `config/templates/` anlegen

**Betroffene Dateien:**
- `config/templates/` — Neue Template-Dateien
- `src/runCli.ts` — Flag parsen
- `src/pipeline.ts` — Template laden und an Prompt uebergeben

---

### 1.6 Multi-Task-Pipeline (Batch-Modus)

**Status:** `geplant`
**Prioritaet:** niedrig

```
devkit batch tasks.yaml
```

```yaml
tasks:
  - "Auth-Middleware hinzufuegen"
  - "Rate-Limiting implementieren"
  - "Error-Logging einbauen"
```

- Mehrere Tasks sequenziell ausfuehren
- Jeder Task baut auf dem Git-State des vorherigen auf
- Gesamtreport am Ende

**Betroffene Dateien:**
- `src/runCli.ts` — Batch-Command
- Neues Modul fuer Batch-Orchestrierung

---

### 1.7 Dry-Run / Preview-Modus

**Status:** `geplant`
**Prioritaet:** niedrig

```
devkit run "<task>" --dry-run
```

- Zeigt generierten Prompt, Config und Agent-Commands an
- Startet keine Agents
- Debugging der Prompt-Generierung und Config-Aufloesung

**Betroffene Dateien:**
- `src/runCli.ts` — Flag parsen
- `src/pipeline.ts` — Dry-Run-Pfad ohne Agent-Ausfuehrung

---

### 1.8 Rollback

**Status:** `geplant`
**Prioritaet:** niedrig

```
devkit rollback <run-id>
```

- Macht Aenderungen eines Runs rueckgaengig
- Basierend auf gespeichertem Git-State vor dem Run
- Setzt gezielt auf den Pre-Run-Zustand zurueck

**Betroffene Dateien:**
- `src/runCli.ts` — Rollback-Command
- `src/pipeline.ts` — Git-State vor Run speichern (commit-hash)

---

### 1.9 Scope-Eingrenzung

**Status:** `geplant`
**Prioritaet:** niedrig

```
devkit run "<task>" --scope src/api/ --scope src/models/
```

- Beschraenkt den Implementer auf bestimmte Verzeichnisse
- Verhindert ungewollte Aenderungen in nicht-relevantem Code

**Betroffene Dateien:**
- `src/runCli.ts` — Flag parsen
- `config/prompts/impl.yaml` — Scope-Anweisung im Prompt

---

### 1.10 Interaktiver Modus

**Status:** `geplant`
**Prioritaet:** niedrig

```
devkit interactive
```

- REPL-artiger Modus mit Session-Kontext
- Task eingeben, Plan sehen, bestaetigen, implementieren, naechster Task
- Iteratives Arbeiten ohne vollen Command je Durchlauf

**Betroffene Dateien:**
- `src/runCli.ts` — Interactive-Command
- Neues Modul fuer REPL-Loop und Session-State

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
    - name: postgres
      url: "http://localhost:3100/mcp"
```

- Planner bekommt Zugriff auf DB-Schemas, GitHub-Issues, Dateisysteme
- Beliebige MCP-Server anschliessbar: Jira, Confluence, Sentry, eigene APIs
- Standardisiertes Tool-Interface ueber Model Context Protocol

**Betroffene Dateien:**
- Neues Modul `src/mcp/` — MCP-Client-Implementierung
- `config/defaults.yaml` — MCP-Server-Konfiguration
- `src/pipeline.ts` — MCP-Tools an Agents weiterreichen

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

**Betroffene Dateien:**
- Neues Modul `src/mcp-server/` — MCP-Server-Implementierung
- `src/main.ts` — Serve-Command
- `package.json` — MCP-SDK-Dependency

---

### 2.3 GitHub Actions / CI-Integration

**Status:** `geplant`
**Prioritaet:** mittel

```yaml
# .github/workflows/devkit.yml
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
- Review-Ergebnis als Check-Status

**Betroffene Dateien:**
- Neues Verzeichnis `action/` — GitHub Action Definition
- `action.yml` — Action Metadata
- `action/entrypoint.sh` — Action Runner

---

### 2.4 LSP-Server (Language Server Protocol)

**Status:** `geplant`
**Prioritaet:** mittel

DevKit als LSP-Server fuer IDE-Integration:

- Inline-Diagnostics: "Dieser Code weicht vom Plan ab"
- CodeActions: "Plan fuer diese Funktion erstellen"
- Hover-Info: Zugehoeriger Plan-Abschnitt zu einer Datei
- Commands: `devkit.run`, `devkit.plan` direkt aus der IDE

**Betroffene Dateien:**
- Neues Modul `src/lsp/` — LSP-Server-Implementierung
- `package.json` — LSP-Dependencies

---

### 2.5 VSCode Extension

**Status:** `geplant`
**Prioritaet:** mittel

Dedizierte VSCode-Extension:

- **Sidebar-Panel:** Run-History, aktiver Plan, Live-Status
- **Plan-Viewer:** plan.md als strukturierter Baum mit Checkboxen
- **Inline-Annotations:** Markiert Dateien die im Plan als betroffen stehen
- **One-Click-Run:** Button in der Statusbar
- **Diff-View:** Implementer-Aenderungen direkt im Editor
- **Kontext-Menue:** Rechtsklick auf Datei → "Plan fuer diese Datei erstellen"

**Betroffene Dateien:**
- Neues Verzeichnis `vscode-extension/` — Eigenes Extension-Projekt
- `vscode-extension/package.json` — Extension Manifest
- `vscode-extension/src/extension.ts` — Extension Entry Point

---

### 2.6 A2A-Protokoll (Agent-to-Agent)

**Status:** `geplant`
**Prioritaet:** niedrig

Implementierung des Google A2A-Protokolls:

```
devkit serve --a2a --port 8080
```

- Planner und Implementer kommunizieren ueber A2A statt ueber Dateien
- Externe Agents koennen sich in die Pipeline einklinken
- Task-Delegation an spezialisierte Agents (Security-Audit, Test-Agent)
- Agent-Discovery ueber Agent Cards

**Nutzen:** MCP = Tool-Zugriff, A2A = Agent-Koordination. Beide Protokolle
ergaenzen sich.

**Betroffene Dateien:**
- Neues Modul `src/a2a/` — A2A-Implementierung
- `config/defaults.yaml` — A2A-Konfiguration

---

### 2.7 Custom Agents

**Status:** `geplant`
**Prioritaet:** mittel

Beliebige CLI-Tools als Agent registrierbar:

```yaml
# config/defaults.yaml
agentPresets:
  claude: { ... }
  codex: { ... }
  aider:
    type: custom
    command: "aider --yes"
    inputMode: stdin
  copilot:
    type: custom
    command: "gh copilot suggest"
    inputMode: arg
```

```
devkit run "<task>" --implementer aider
```

- Konfigurierbar ueber YAML: Command, Argumente, Input-Modus (stdin/file/arg)
- Macht DevKit agent-agnostisch

**Betroffene Dateien:**
- `src/agents/custom.ts` — Custom-Agent-Klasse
- `src/agents/index.ts` — Factory erweitern
- `src/agents/types.ts` — CustomAgentConfig
- `config/defaults.yaml` — Custom-Presets

---

## 3. Infrastruktur-Features

Features die Monitoring, Erweiterbarkeit und Datenanbindung betreffen.

### 3.1 OpenTelemetry / Observability

**Status:** `geplant`
**Prioritaet:** mittel

```yaml
# config/defaults.yaml
telemetry:
  exporter: otlp
  endpoint: "http://localhost:4317"
  serviceName: devkit
```

- Jeder Run als Trace mit Spans (plan, implement, review)
- Token-Verbrauch, Laufzeiten, Fehlerraten pro Agent
- Dashboards in Grafana/Jaeger
- Cost-Tracking: API-Credit-Verbrauch pro Run

**Betroffene Dateien:**
- Neues Modul `src/telemetry/` — OTLP-Integration
- `src/pipeline.ts` — Spans erzeugen
- `package.json` — OpenTelemetry-Dependencies

---

### 3.2 Plugin-System

**Status:** `geplant`
**Prioritaet:** mittel

```
devkit plugin install devkit-plugin-eslint
devkit plugin install devkit-plugin-test-runner
```

```yaml
# config/plugins.yaml
plugins:
  - name: eslint
    hook: post-implement
    command: "npx eslint --fix ."
  - name: test-runner
    hook: post-implement
    command: "npm test"
    failAction: replan
```

Lifecycle-Hooks:
- `pre-plan`
- `post-plan`
- `pre-implement`
- `post-implement`
- `post-review`

**Betroffene Dateien:**
- Neues Modul `src/plugins/` — Plugin-Loader und Hook-System
- `config/plugins.yaml` — Plugin-Konfiguration
- `src/pipeline.ts` — Hook-Aufrufe in Pipeline einfuegen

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
- Inkrementelle Updates: Nur geaenderte Dateien neu indexieren
- Backends: SQLite+Embeddings, Pinecone, Chroma

**Betroffene Dateien:**
- Neues Modul `src/rag/` — Indexierung und Retrieval
- `src/pipeline.ts` — Kontext aus Index an Planner uebergeben
- `config/defaults.yaml` — RAG-Backend-Konfiguration

---

### 3.4 Multi-Agent-Orchestrierung mit Anthropic Agent SDK

**Status:** `geplant`
**Prioritaet:** niedrig

```yaml
# config/defaults.yaml
orchestration:
  mode: sdk
  agents:
    planner:
      model: claude-opus-4-6
      tools: [Read, Write, Edit, Bash, mcp_github]
    reviewer:
      model: claude-sonnet-4-6
      tools: [Read, Grep]
    implementer:
      model: claude-sonnet-4-6
      tools: [Read, Write, Edit, Bash]
```

- Agents laufen in-process statt als CLI-Subprocesse
- Direkte Tool-Weitergabe zwischen Agents
- Gueenstigere Modelle fuer einfache Phasen (Haiku fuer Review)
- Prompt-Caching, Structured Output

**Betroffene Dateien:**
- Neues Modul `src/sdk/` — Agent-SDK-Integration
- `src/pipeline.ts` — Alternativer Orchestrierungspfad
- `package.json` — `@anthropic-ai/claude-code-sdk` Dependency

---

## Uebersicht und Roadmap

### Phase 1 — Grundlagen (hohe Prioritaet)

| Feature                         | Kategorie    |
|---------------------------------|--------------|
| Mehrstufige Pipeline            | Workflow     |
| Review-Phase                    | Workflow     |
| Run-History                     | Workflow     |
| MCP-Client                      | Integration  |
| MCP-Server                      | Integration  |

### Phase 2 — Erweiterung (mittlere Prioritaet)

| Feature                         | Kategorie      |
|---------------------------------|----------------|
| Kontext-Dateien                 | Workflow       |
| Plan-Templates                  | Workflow       |
| Custom Agents                   | Integration    |
| GitHub Actions                  | Integration    |
| LSP-Server                      | Integration    |
| VSCode Extension                | Integration    |
| OpenTelemetry                   | Infrastruktur |
| Plugin-System                   | Infrastruktur |

### Phase 3 — Zukunft (niedrige Prioritaet)

| Feature                         | Kategorie      |
|---------------------------------|----------------|
| Batch-Modus                     | Workflow       |
| Dry-Run                         | Workflow       |
| Rollback                        | Workflow       |
| Scope-Eingrenzung               | Workflow       |
| Interaktiver Modus              | Workflow       |
| A2A-Protokoll                   | Integration    |
| RAG-Anbindung                   | Infrastruktur |
| Agent SDK Orchestrierung        | Infrastruktur |
