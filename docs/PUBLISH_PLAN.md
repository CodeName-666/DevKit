# Feature: Issue-Tracker-Integration (Plan Publishing)

## Context

DevKit erstellt Plaene als lokale `plan.md`. Dieses Feature erweitert die Pipeline um einen **optionalen Publishing-Schritt**, der den Plan als Haupt-Issue mit Sub-Tickets fuer jede Implementierungsphase in einem Issue-Tracker anlegt. Unterstuetzte Backends: **Jira** und **GitHub Issues** — erweiterbar ueber ein Provider-Interface.

Die lokale `plan.md` bleibt bestehen (sie ist die Schnittstelle zum Implementer). Publishing ist ein zusaetzlicher Post-Plan-Schritt.

---

## Architektur

```
devkit plan "Aufgabe" --publish jira --project DEVKIT
devkit plan "Aufgabe" --publish github --repo owner/repo
devkit run  "Aufgabe" --publish jira --project DEVKIT
```

### Neues Modul: `src/publishers/`

```
src/publishers/
  types.ts          — IssuePublisher-Interface, gemeinsame Typen
  parser.ts         — Plan-Markdown → strukturierte Phasen parsen
  jira.ts           — Jira-Publisher (REST API via fetch)
  github.ts         — GitHub-Publisher (REST API via fetch)
  index.ts          — Factory: createPublisher("jira" | "github", config)
```

### Interface (`src/publishers/types.ts`)

```ts
type PlanPhase = {
  title: string;           // z.B. "Phase 1: Run-Verzeichnis"
  description: string;     // Markdown-Inhalt der Phase
  acceptanceCriteria: string[];
};

type ParsedPlan = {
  title: string;           // Aufgaben-Zusammenfassung
  overview: string;        // Gesamter Plan als Markdown (fuer Haupt-Issue)
  phases: PlanPhase[];     // Einzelne Phasen → werden Sub-Tickets
};

type PublishResult = {
  mainIssueId: string;     // z.B. "DEVKIT-42" oder "#123"
  mainIssueUrl: string;
  subIssues: Array<{
    id: string;
    url: string;
    phase: string;
  }>;
};

type PublisherConfig = {
  type: "jira" | "github";
  // Jira-spezifisch:
  project?: string;        // Project Key, z.B. "DEVKIT"
  issueType?: string;      // Default: "Task"
  subIssueType?: string;   // Default: "Subtask"
  baseUrl?: string;        // Jira-Instanz-URL
  // GitHub-spezifisch:
  repo?: string;           // "owner/repo"
  labels?: string[];       // Labels fuer Issues
};

interface IssuePublisher {
  publish(plan: ParsedPlan, config: PublisherConfig): Promise<PublishResult>;
}
```

### Plan-Parser (`src/publishers/parser.ts`)

Parst `plan.md` anhand der Markdown-Struktur:
- `## Phase N: ...` → jeweils ein Sub-Ticket
- `### Abnahmekriterien` → Acceptance Criteria
- Alles oberhalb der ersten Phase → Overview fuer Haupt-Issue

Keine externe Abhaengigkeit noetig, einfaches Regex/String-Parsing auf Markdown-Headings.

### Jira-Publisher (`src/publishers/jira.ts`)

- Erstellt Haupt-Issue (Task oder Epic) via REST API
- Erstellt Sub-Tickets mit `parent`-Verlinkung
- Auth: API-Token via Env-Variable `JIRA_API_TOKEN` + `JIRA_EMAIL` + `JIRA_BASE_URL`
- Verwendet `fetch` (kein extra SDK noetig, Node 18+ hat fetch built-in)

### GitHub-Publisher (`src/publishers/github.ts`)

- Erstellt Haupt-Issue via GitHub REST API
- Erstellt Sub-Issues und verlinkt sie im Body des Haupt-Issues (Tasklist-Syntax)
- Auth: `GITHUB_TOKEN` Env-Variable
- Verwendet `fetch` (kein extra SDK noetig)

---

## Aenderungen an bestehenden Dateien

### `src/runCli.ts`
- Neue CLI-Flags in `parseRunArgs`: `--publish <jira|github>`, `--project <key>`, `--repo <owner/repo>`
- Nach erfolgreichem Plan: Publisher aufrufen, Ergebnis ausgeben

### `src/pipeline.ts` / `src/pipelinePhases.ts`
- `PipelineRunOptions` erweitern: `publish?: PublisherConfig`
- `PipelineResult` erweitern: `publishResult?: PublishResult`
- Nach `runPlanPhase` und vor `runImplementPhase`: Plan parsen + publishen

### `config/defaults.yaml`
- Optionaler `publish`-Block fuer Default-Publisher-Config:
```yaml
publish:
  defaultProvider: null     # "jira" | "github" | null
  jira:
    issueType: Task
    subIssueType: Subtask
  github:
    labels: ["devkit-plan"]
```

### `src/config/types.ts`
- Neuer `PublishConfig`-Typ fuer die YAML-Config

---

## Neue Dateien

| Datei | Zweck | ~LOC |
|-------|-------|------|
| `src/publishers/types.ts` | Interface + Typen | ~40 |
| `src/publishers/parser.ts` | plan.md → ParsedPlan | ~60 |
| `src/publishers/jira.ts` | Jira REST API Client | ~80 |
| `src/publishers/github.ts` | GitHub REST API Client | ~70 |
| `src/publishers/index.ts` | Factory + Re-Exports | ~20 |
| `tests/publishers/parser.test.ts` | Parser-Tests | ~60 |
| `tests/publishers/jira.test.ts` | Jira-Publisher-Tests (gemockt) | ~50 |
| `tests/publishers/github.test.ts` | GitHub-Publisher-Tests (gemockt) | ~50 |

**Gesamt: ~430 LOC + Tests**

---

## Implementierungsreihenfolge

### Phase 1: Typen und Parser (unabhaengig)
1. `src/publishers/types.ts` — Interface und Typen definieren
2. `src/publishers/parser.ts` — Plan-Markdown-Parser
3. `tests/publishers/parser.test.ts` — Parser-Tests mit Beispiel-plan.md

### Phase 2: Publisher-Implementierungen (parallel moeglich)
4. `src/publishers/jira.ts` — Jira-Publisher
5. `src/publishers/github.ts` — GitHub-Publisher
6. `src/publishers/index.ts` — Factory
7. Tests fuer beide Publisher (gemockte HTTP-Calls)

### Phase 3: Pipeline- und CLI-Integration
8. `src/config/types.ts` — PublishConfig-Typ hinzufuegen
9. `config/defaults.yaml` — publish-Block
10. `src/pipelinePhases.ts` — Publishing nach Plan-Phase
11. `src/pipeline.ts` — PublishResult durchreichen
12. `src/runCli.ts` — Neue Flags, Ergebnis-Ausgabe

### Phase 4: Tests und Validation
13. Integrationstests: Plan → Parse → Publish (gemockt)
14. CLI-Tests: Neue Flags
15. `npm run check` gruen

---

## Authentifizierung

| Provider | Env-Variablen | Fallback |
|----------|---------------|----------|
| Jira | `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` | Fehler mit Hinweis |
| GitHub | `GITHUB_TOKEN` | `gh auth token` (GitHub CLI) |

---

## Verifikation

1. **Unit-Tests:** `npm test` — Parser, Publisher (gemockt), CLI-Flags
2. **Manuell Jira:** `devkit plan "Test-Aufgabe" --publish jira --project <KEY>` → pruefen ob Epic + Subtasks erstellt
3. **Manuell GitHub:** `devkit plan "Test-Aufgabe" --publish github --repo <owner/repo>` → pruefen ob Issues erstellt
4. **Ohne Flag:** `devkit plan "Aufgabe"` → Verhalten unveraendert (kein Publishing)
5. **CI:** `npm run check` gruen
