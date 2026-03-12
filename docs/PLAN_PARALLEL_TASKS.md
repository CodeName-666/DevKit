# Parallele Task-Implementierung via DAG-Scheduling

## Ziel

Im `--structured`-Mode enthaelt `refinement.json` eine Liste von Tasks mit Datei-Zuordnung.
Diese Tasks sollen parallel durch mehrere LLM-Instanzen implementiert werden koennen,
gesteuert durch einen Abhaengigkeitsgraphen (DAG) mit Wave-basiertem Scheduling.

## Voraussetzungen

- Structured-Mode ist vollstaendig implementiert (refinement.json + plan.md-Generierung)
- Bestehende serielle Pipeline bleibt ohne `--parallel` unveraendert

---

## Phase 1: Task-Schema erweitern

### Aenderungen an refinement.json

Aktuelles Task-Format:
```json
{
  "file": "src/validators.ts",
  "action": "create",
  "description": "Validierungslogik fuer Config-Eingaben"
}
```

Neues Task-Format:
```json
{
  "id": "task-3",
  "file": "src/validators.ts",
  "action": "create | modify | delete",
  "description": "Validierungslogik fuer Config-Eingaben",
  "depends_on": ["task-1"],
  "interface_contract": {
    "exports": ["validate(input: RawConfig): ValidConfig"],
    "imports": ["src/types.ts#RawConfig", "src/types.ts#ValidConfig"]
  }
}
```

### Neue Felder

| Feld | Typ | Pflicht | Zweck |
|------|-----|---------|-------|
| `id` | `string` | ja | Eindeutige Task-ID fuer Abhaengigkeitsreferenzen |
| `depends_on` | `string[]` | ja (leer erlaubt) | IDs der Tasks, die vorher abgeschlossen sein muessen |
| `interface_contract` | `object` | nein | Typsignaturen, gegen die implementiert wird |
| `interface_contract.exports` | `string[]` | nein | Was dieser Task exportiert (TypeScript-Signaturen) |
| `interface_contract.imports` | `string[]` | nein | Was dieser Task aus anderen Tasks braucht (`datei#symbol`) |

### Implementierung

- **Datei:** `src/config/types.ts` — `StructuredTask` erweitern
- **Datei:** `src/config/loader.ts` — `parseStructuredRefinement()` validiert neue Felder:
  - `id` muss eindeutig sein
  - `depends_on` darf nur existierende IDs referenzieren
  - Keine zirkulaeren Abhaengigkeiten (Zykluserkennung)
- **Datei:** `config/prompts/refine.yaml` — Prompt erhaelt Anweisung, IDs und Abhaengigkeiten zu vergeben
- **Rueckwaertskompatibilitaet:** Wenn `id` fehlt, wird automatisch `task-{index}` vergeben und `depends_on` bleibt `[]` (serielle Ausfuehrung als Fallback)

### Tests

- Schema-Validierung mit neuen Feldern
- Duplikat-ID-Erkennung
- Zykluserkennung (`task-1 -> task-2 -> task-1`)
- Unbekannte `depends_on`-Referenz
- Fallback: alte Tasks ohne `id` bekommen automatische IDs

---

## Phase 2: DAG-Builder und Wave-Scheduler

### DAG-Algorithmus

```
Eingabe: tasks[] mit id und depends_on
Ausgabe: waves[][] — Gruppen parallel ausfuehrbarer Tasks

1. Baue Adjazenzliste: fuer jeden Task die Liste seiner Abhaengigkeiten
2. Berechne In-Degree: Anzahl eingehender Kanten pro Task
3. Wiederhole bis alle Tasks zugeordnet:
   a. Finde alle Tasks mit In-Degree 0 → das ist die naechste Wave
   b. Entferne diese Tasks aus dem Graphen (reduziere In-Degrees der Nachfolger)
   c. Wenn keine Tasks mit In-Degree 0 aber noch Tasks uebrig → Zyklus (Fehler)
```

Das ist Kahns Algorithmus fuer topologische Sortierung, erweitert um Schichtbildung.

### Implementierung

- **Neue Datei:** `src/scheduler.ts` (< 150 LOC)
  - `buildDag(tasks: StructuredTask[]): DagNode[]` — Adjazenzliste aufbauen
  - `computeWaves(dag: DagNode[]): StructuredTask[][]` — Waves berechnen
  - `validateDag(dag: DagNode[]): void` — Zyklen und fehlende Referenzen pruefen
- **Typen:**
  ```typescript
  type DagNode = {
    task: StructuredTask;
    dependsOn: Set<string>;
    dependedBy: Set<string>;
  };
  ```

### Beispiel

```
Tasks:
  task-1: types.ts (create)           depends_on: []
  task-2: validators.ts (create)      depends_on: [task-1]
  task-3: parser.ts (create)          depends_on: [task-1]
  task-4: pipeline.ts (modify)        depends_on: [task-2, task-3]
  task-5: tests/validators.test.ts    depends_on: [task-2]

Resultierende Waves:
  Wave 1: [task-1]
  Wave 2: [task-2, task-3]
  Wave 3: [task-4, task-5]
```

### Tests

- Einfacher linearer Graph → eine Task pro Wave
- Voellig unabhaengige Tasks → alles in einer Wave
- Diamant-Graph (1→2,3→4) → drei Waves
- Leere Task-Liste → leere Waves
- Einzelner Task → eine Wave
- Zyklus → Fehler mit betroffenen Task-IDs

---

## Phase 3: Paralleler Task-Runner

### Architektur

```
runParallelImplementPhase()
  │
  ├── refinement.json laden und parsen
  ├── DAG bauen, Waves berechnen
  │
  ├── Wave 1 ──┬── Task A (Git-Worktree A) ── LLM A
  │            └── Task B (Git-Worktree B) ── LLM B
  │            (warte auf alle)
  │            Merge + tsc-Check
  │
  ├── Wave 2 ──┬── Task C (Git-Worktree C) ── LLM C
  │            └── Task D (Git-Worktree D) ── LLM D
  │            (warte auf alle)
  │            Merge + tsc-Check
  │
  └── Ergebnis: Gesamtstatus + pro-Task-Status
```

### Isolation per Git-Worktree

Jeder parallele Task arbeitet in einem eigenen Git-Worktree:
- `git worktree add .devkit/worktrees/task-{id} -b devkit/task-{id}`
- LLM bekommt den Worktree als `cwd`
- Nach Abschluss: `git diff` aus dem Worktree extrahieren
- Patch auf Hauptbranch anwenden
- Worktree aufraeumen: `git worktree remove`

### Task-spezifischer Implementer-Prompt

Jeder LLM bekommt einen fokussierten Prompt:
```
Du implementierst genau einen Task aus einem groesseren Plan.

Task: {{task.description}}
Datei: {{task.file}}
Aktion: {{task.action}}

Interface-Contract:
- Du exportierst: {{task.interface_contract.exports}}
- Du importierst: {{task.interface_contract.imports}}

Kontext:
- Gesamtplan (Ueberblick): {{planPath}}
- Vollstaendiger Plan: {{refinementPath}}

WICHTIG:
- Aendere NUR die Datei {{task.file}}
- Halte dich exakt an die Interface-Contracts
- Fuehre keine Aenderungen an anderen Dateien durch
```

### Merge-Strategie nach jeder Wave

1. Patches aller Tasks der Wave einsammeln
2. Sequentiell auf den Hauptbranch anwenden (git apply)
3. Bei Merge-Konflikt: Repair-LLM auf den Konflikt ansetzen oder Wave als fehlgeschlagen melden
4. Nach erfolgreichem Merge: `tsc --noEmit` ausfuehren
5. TypeScript-Fehler → betroffene Tasks der naechsten Wave als Repair-Tasks einfuegen

### Concurrency-Limit

- Standard: 3 parallele Tasks (konfigurierbar)
- Innerhalb einer Wave mit mehr Tasks als Limit: Batch-weise ausfuehren
- `--concurrency N` CLI-Flag

### Implementierung

- **Datei:** `src/pipelinePhases.ts` — `runParallelImplementPhase()` hinzufuegen
- **Datei:** `src/pipeline.ts` — bei `--parallel` den neuen Runner verwenden
- **Neuer Prompt:** `config/prompts/task-impl.yaml` — Task-spezifischer Implementer-Prompt
- **Worktree-Helfer:** in `src/scheduler.ts` oder eigene Utility
  - `createTaskWorktree(cwd, taskId): string` — Worktree erstellen, Pfad zurueckgeben
  - `extractTaskPatch(worktreePath): string` — git diff als Patch
  - `cleanupWorktree(worktreePath): void` — Worktree entfernen

### Tests

- 2 unabhaengige Tasks parallel → beide Patches angewendet
- Task mit Abhaengigkeit → wartet auf vorherige Wave
- Merge-Konflikt → Fehlermeldung mit betroffenen Dateien
- tsc-Fehler nach Merge → Fehler gemeldet
- Concurrency-Limit respektiert (3 Tasks, Limit 2 → 2 Batches)
- Ein Task schlaegt fehl → abhaengige Tasks abgebrochen, Rest laeuft weiter

---

## Phase 4: CLI-Integration

### Neue Flags

| Flag | Default | Beschreibung |
|------|---------|-------------|
| `--parallel` | false | Aktiviert parallele Task-Ausfuehrung (setzt `--structured` voraus) |
| `--concurrency N` | 3 | Max. parallele LLM-Instanzen |

### Kommando-Verhalten

```bash
# Seriell (unveraendert)
devkit run "Feature X"
devkit run --structured "Feature X"

# Parallel
devkit run --structured --parallel "Feature X"
devkit run --structured --parallel --concurrency 5 "Feature X"

# Nur Plan (pruefen, welche Waves entstehen)
devkit plan --structured "Feature X"
# → zeigt refinement.json mit IDs und Abhaengigkeiten

# Implement mit bestehendem Plan
devkit implement <run-id> --parallel
```

### Show-Kommando erweitern

`devkit show <run-id>` zeigt bei parallelen Runs zusaetzlich:
- Wave-Uebersicht mit Task-Status (erfolgreich/fehlgeschlagen/uebersprungen)
- Pro Task: Dauer, geaenderte Dateien, ggf. Fehlermeldung
- Merge-Status nach jeder Wave

### Implementierung

- **Datei:** `src/runCli.ts` — `--parallel` und `--concurrency` parsen
- **Datei:** `src/config/types.ts` — `CliMessagesConfig.options` erweitern
- **Datei:** `config/messages.yaml` — Hilfetexte fuer neue Flags

### Tests

- `--parallel` ohne `--structured` → Fehlermeldung
- `--concurrency` ohne `--parallel` → Warnung oder Ignorierung
- `--concurrency 0` oder negativ → Fehlermeldung
- Show-Ausgabe mit Wave-Details

---

## Phase 5: Progress-Reporting und Fehlerbehandlung

### Erweitertes Reporting

Parallele Ausfuehrung braucht mehrzeiliges Progress-Reporting:

```
Wave 1/3
  ├─ task-1 (types.ts)          ✓ 12s
Wave 2/3
  ├─ task-2 (validators.ts)     ✓ 28s
  ├─ task-3 (parser.ts)         ✗ Fehler nach 15s
Wave 2/3: Merge + TypeScript-Check  ✓
Wave 3/3
  ├─ task-4 (pipeline.ts)       ✓ 34s
  ├─ task-5 (tests)             ⊘ uebersprungen (abhaengig von task-3)
```

### Fehlerbehandlungs-Strategien

| Situation | Verhalten |
|-----------|-----------|
| Task schlaegt fehl | Abhaengige Tasks markieren als "uebersprungen", Rest der Wave laeuft weiter |
| Merge-Konflikt | Wave als teilweise fehlgeschlagen melden, Konflikt-Details speichern |
| tsc-Fehler nach Merge | Betroffene Dateien identifizieren, optionaler Repair-Durchlauf |
| Alle Tasks einer Wave fehlgeschlagen | Pipeline abbrechen |
| LLM-Timeout | Task als fehlgeschlagen werten, keine Wiederholung |

### Implementierung

- **Datei:** `src/progress.ts` — Multi-Task-Reporter
- **Datei:** `src/scheduler.ts` — Fehler-Propagation im DAG (abhaengige Tasks markieren)
- **Run-Artefakte:** Pro Task ein Unterverzeichnis im Run-Dir:
  ```
  .devkit/runs/<run-id>/
    ├── plan.md
    ├── refinement.json
    ├── config.json
    ├── tasks/
    │   ├── task-1/
    │   │   ├── stdout.txt
    │   │   ├── stderr.txt
    │   │   └── patch.diff
    │   ├── task-2/
    │   │   └── ...
    ├── waves.json          ← Wave-Zuordnung + Status pro Task
    └── merge-log.txt       ← Merge-Protokoll
  ```

### Tests

- Fehler-Propagation: Task-3 fehlgeschlagen → Task-4 (abhaengig) uebersprungen, Task-5 (unabhaengig) laeuft
- Alle Tasks erfolgreich → Gesamtstatus "success"
- Mindestens ein Task fehlgeschlagen → Gesamtstatus "partial" oder "error"
- Artefakte pro Task gespeichert und abrufbar

---

## Phase 6: Refine-Prompt fuer DAG-Planung optimieren

### Anpassungen am Planner

Der Refine-Prompt muss den Planner anleiten, sinnvolle Abhaengigkeiten zu erkennen:

- Dateien die Types/Interfaces definieren → keine Abhaengigkeiten, fruehe Wave
- Dateien die importieren → abhaengig von den importierten Dateien
- Tests → abhaengig von der getesteten Datei
- Regel: Eine Datei pro Task. Wenn ein Task mehrere Dateien aendern muesste, aufteilen

### Heuristiken im Prompt

```
Regeln fuer depends_on:
- Ein Task der eine neue Datei erstellt hat keine Abhaengigkeiten,
  es sei denn er importiert aus einer anderen neuen Datei
- Ein Task der eine bestehende Datei aendert ist abhaengig von Tasks
  die seine Imports erstellen oder aendern
- Test-Tasks sind immer abhaengig vom Task der die getestete Datei betrifft
- Vermeide ueberfluessige Abhaengigkeiten: wenn A→B→C, dann braucht C
  kein explizites depends_on zu A
```

### Interface-Contract-Generierung

Der Planner soll fuer jeden Task die exportierten und importierten Signaturen angeben.
Das ermoeglicht:
- Isolierte Implementierung ohne den Code der Abhaengigkeiten zu sehen
- Nachtraegliche Validierung: stimmen die tatsaechlichen Exports mit dem Contract ueberein?

### Tests

- Planner erzeugt IDs und Abhaengigkeiten bei `--structured --parallel`
- Contracts sind konsistent (was Task A exportiert, importiert Task B)
- Keine Zyklen in planner-generierten Abhaengigkeiten

---

## Reihenfolge und Abhaengigkeiten der Phasen

```
Phase 1 (Schema) ──→ Phase 2 (DAG) ──→ Phase 3 (Runner) ──→ Phase 4 (CLI)
                                                          ──→ Phase 5 (Reporting)
                                                    Phase 6 (Prompt) kann parallel zu 4+5
```

- **Phase 1 + 2** sind Voraussetzung fuer alles Weitere
- **Phase 3** ist der Kern — ohne Runner keine Parallelisierung
- **Phase 4 + 5** koennen parallel entwickelt werden
- **Phase 6** ist unabhaengig von der Infrastruktur und kann frueher beginnen

## Architektur-Budget (DevKit-intern)

Fuer DevKit selbst gelten die 15-Datei-Constraints. Neue Dateien:
- `src/scheduler.ts` — DAG + Waves + Worktree-Helfer
- `config/prompts/task-impl.yaml` — Task-Implementer-Prompt

Das sind 1-2 neue Dateien. Der Rest sind Aenderungen an bestehenden Dateien.
Fuer Projekte die DevKit nutzen gelten diese Limits natuerlich nicht.

## Offene Entscheidungen

1. **Repair-Durchlauf nach tsc-Fehler:** Automatisch oder manuell?
   → Empfehlung: Erst manuell, spaeter optional automatisch
2. **Maximale Worktree-Anzahl:** Hart begrenzen oder dem OS ueberlassen?
   → Empfehlung: Soft-Limit via `--concurrency`, Default 3
3. **Patch-Format:** `git diff` oder `git format-patch`?
   → Empfehlung: `git diff` — einfacher, keine Commit-Metadaten noetig
4. **Partial Success:** Ist ein Run "erfolgreich" wenn 4/5 Tasks klappen?
   → Empfehlung: Neuer Status `partial`, nur `success` wenn alles durch ist
5. **Replan bei Parallel-Runs:** Wie soll `replan` mit DAG-Tasks umgehen?
   → Empfehlung: Vorerst nicht unterstuetzen, spaetere Phase
