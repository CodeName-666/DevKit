# Resume V2: Plan-First Analyse-Ansatz

## Motivation

Das aktuelle `devkit resume <runId>` springt direkt in die Wave-Schleife:
Patches blind wiederverwenden oder Tasks identisch neu ausfuehren — ohne zu
verstehen *warum* etwas gescheitert ist. Das fuehrt zu:

- Wiederholung derselben Fehler (z.B. Merge-Konflikte, Permission Denied)
- Kein Ueberblick fuer den User vor der Ausfuehrung
- Bekannte Bugs (new-file, Encoding) werden nicht proaktiv abgefangen

**Neuer Ansatz:** Resume startet einen Analyse-/Planer-Schritt der den
bisherigen Progress auswertet, Fehler kategorisiert und eine Task-spezifische
Resume-Strategie erstellt — bevor irgendein Agent oder git apply laeuft.

---

## Architektur-Ueberblick

```
devkit resume <runId>
  |
  v
[1] analyzeRunProgress()        <-- NEU
  |  Liest waves.json, merge-log, stderr, patches
  |  Kategorisiert Fehler pro Task
  |  Erzeugt ResumeAnalysis
  |
  v
[2] buildResumePlan()           <-- NEU
  |  Entscheidet pro Task: reuse / rerun / rerun-with-fix / skip
  |  Passt Prompts an bei bekannten Fehlermustern
  |  Erzeugt ResumePlan
  |
  v
[3] Analyse-Ausgabe an User     <-- NEU
  |  Tabellarische Uebersicht: was passiert ist, was geplant ist
  |
  v
[4] executeResumePlan()         <-- Refactored aus runResumePhase()
     Fuehrt den Plan aus statt blind zu iterieren
```

---

## Neue Typen (in runDir.ts)

```typescript
/** Kategorisierung eines Task-Fehlers */
type FailureCategory =
  | "merge-conflict"      // git apply gescheitert
  | "new-file-exists"     // new file mode auf existierende Datei
  | "permission-denied"   // Windows file lock
  | "encoding-error"      // double-encoded UTF-8
  | "agent-error"         // Codex/Claude Fehler (timeout, crash)
  | "dependency-failed"   // Vorgaenger-Task gescheitert
  | "typecheck-failed"    // Wave-Typecheck gescheitert
  | "unknown";

/** Analyse eines einzelnen Tasks */
interface TaskAnalysis {
  taskId: string;
  file: string;
  status: "success" | "error" | "skipped" | "pending";
  wave: number;
  failureCategory?: FailureCategory;
  errorMessage?: string;
  hasPatch: boolean;         // patch.diff existiert und ist nicht leer
  patchApplied: boolean;     // Patch bereits im Working Tree
}

/** Gesamt-Analyse eines Runs */
interface ResumeAnalysis {
  runId: string;
  totalTasks: number;
  succeeded: number;
  failed: number;
  skipped: number;
  pending: number;
  tasks: TaskAnalysis[];
  failureSummary: Record<FailureCategory, string[]>;  // category -> taskIds
}

/** Strategie pro Task */
type TaskStrategy =
  | { action: "skip"; reason: string }           // bereits erfolgreich
  | { action: "reuse-patch" }                     // Patch existiert, nochmal applyen
  | { action: "rerun" }                           // Agent neu ausfuehren
  | { action: "rerun-with-context"; context: string }  // Agent mit Extra-Kontext
  | { action: "direct-write"; reason: string };   // Patch direkt via fs schreiben

/** Ausfuehrungsplan fuer Resume */
interface ResumePlan {
  runId: string;
  strategies: Map<string, TaskStrategy>;  // taskId -> strategy
  summary: string;                        // Menschenlesbare Zusammenfassung
}
```

---

## Schritt 1: analyzeRunProgress()

**Datei:** `src/resumeAnalyzer.ts` (neu)

**Aufgaben:**
1. `waves.json` laden → Task-Status-Uebersicht
2. Fuer jeden fehlgeschlagenen Task:
   - `stderr.txt` lesen → Fehlermeldung extrahieren
   - `patch.diff` pruefen → existiert? leer?
   - `merge-log.txt` lesen → Merge-Fehler finden
   - `isPatchApplied()` pruefen → bereits im Working Tree?
3. Fehler kategorisieren anhand von Pattern-Matching:
   - `"already exists in working directory"` → `new-file-exists`
   - `"Permission denied"` / `"unable to unlink"` → `permission-denied`
   - `"CONFLICT"` / `"patch does not apply"` → `merge-conflict`
   - Encoding-Heuristik (Ã¼, Ã¶ etc.) → `encoding-error`
   - `"vorherige Wave"` / Dependency im Error → `dependency-failed`
   - Typecheck-Error in Wave → `typecheck-failed`
   - Sonst → `agent-error` oder `unknown`
4. `ResumeAnalysis` zurueckgeben

**Implementierung:**

```typescript
export async function analyzeRunProgress(
  cwd: string,
  runId: string
): Promise<ResumeAnalysis> {
  const runDir = resolveRunDir(cwd, runId);
  const state = readParallelState(runDir);
  // ... Fehler-Kategorisierung pro Task
  // ... failureSummary aggregieren
  return analysis;
}
```

**Fehler-Kategorisierung** via einfaches Pattern-Matching auf error-Strings:

```typescript
function categorizeFailure(
  error: string | undefined,
  stderrContent: string,
  mergeLogContent: string
): FailureCategory {
  if (!error && !stderrContent) return "unknown";
  const combined = `${error ?? ""}\n${stderrContent}\n${mergeLogContent}`;
  if (/already exists in working directory/i.test(combined)) return "new-file-exists";
  if (/permission denied|unable to unlink/i.test(combined)) return "permission-denied";
  if (/CONFLICT|patch does not apply|does not exist in index/i.test(combined)) return "merge-conflict";
  if (/\xc3\xbc|\xc3\xb6|\xc3\xa4/i.test(combined)) return "encoding-error";
  if (/vorherige Wave|dependency/i.test(combined)) return "dependency-failed";
  if (/typecheck/i.test(combined)) return "typecheck-failed";
  return "agent-error";
}
```

---

## Schritt 2: buildResumePlan()

**Datei:** `src/resumeAnalyzer.ts`

**Entscheidungslogik pro Task:**

| Status | Patch vorhanden? | Patch applied? | Failure Category | Strategie |
|--------|-----------------|----------------|------------------|-----------|
| success | - | - | - | `skip` |
| error | ja | ja | - | `skip` (bereits applied) |
| error | ja | nein | merge-conflict | `rerun-with-context` (aktuellen Datei-Stand mitgeben) |
| error | ja | nein | new-file-exists | `direct-write` (Datei vorher entfernen, dann apply) |
| error | ja | nein | permission-denied | `direct-write` (via fs.writeFileSync statt git apply) |
| error | ja | nein | encoding-error | `rerun-with-context` (UTF-8 Hinweis im Prompt) |
| error | ja | nein | sonstiges | `reuse-patch` (nochmal versuchen) |
| error | nein | - | - | `rerun` |
| skipped | - | - | dependency-failed | `rerun` (falls Dependency jetzt ok) |
| pending | - | - | - | `rerun` |

```typescript
export function buildResumePlan(
  analysis: ResumeAnalysis,
  state: ParallelRunState
): ResumePlan {
  const strategies = new Map<string, TaskStrategy>();
  for (const task of analysis.tasks) {
    strategies.set(task.taskId, decideStrategy(task, state));
  }
  return {
    runId: analysis.runId,
    strategies,
    summary: formatPlanSummary(analysis, strategies)
  };
}
```

---

## Schritt 3: Analyse-Ausgabe an User

**Datei:** `src/runCli.ts` (resume-Handler anpassen)

Vor der Ausfuehrung wird dem User eine Uebersicht angezeigt:

```
Resume-Analyse fuer Run abc123:
  11 Tasks total: 8 success, 2 error, 1 skipped

Fehlgeschlagene Tasks:
  task-csrf-login    [merge-conflict]    → rerun mit aktuellem Datei-Kontext
  task-csrf-register [new-file-exists]   → direct-write (Datei existiert bereits)
  task-csrf-settings [dependency-failed] → rerun (Dependency jetzt ok)

Starte Resume...
```

---

## Schritt 4: executeResumePlan()

**Datei:** `src/parallelPipeline.ts` (runResumePhase refactored)

Die bestehende `runResumePhase()` wird umgebaut:

```typescript
export async function runResumePhase(options: ResumeOptions): Promise<ImplementResult> {
  // --- Phase 1: Analyse ---
  const analysis = await analyzeRunProgress(options.cwd, options.runId);
  options.onStatus?.(`Resume-Analyse: ${analysis.succeeded}/${analysis.totalTasks} erfolgreich, ${analysis.failed} fehler, ${analysis.skipped} uebersprungen`);

  // --- Phase 2: Plan ---
  const state = readParallelState(runDir);
  const plan = buildResumePlan(analysis, state);
  options.onStatus?.(plan.summary);

  // --- Phase 3: Ausfuehrung nach Plan ---
  // Statt blind reuseTaskPatch() → plan.strategies pro Task abarbeiten
  for (const [taskId, strategy] of plan.strategies) {
    switch (strategy.action) {
      case "skip": continue;
      case "reuse-patch": /* bestehende reuseTaskPatch Logik */ break;
      case "rerun": /* bestehende runWaveTasks Logik */ break;
      case "rerun-with-context": /* runWaveTasks mit erweitertem Prompt */ break;
      case "direct-write": /* neuer Pfad: fs-basiertes Patch-Apply */ break;
    }
  }
  // ...
}
```

### Aenderungen an bestehenden Funktionen

**`reuseTaskPatch()`** — bleibt bestehen, wird aber nur noch aufgerufen wenn
die Strategie `reuse-patch` ist.

**`runWaveTasks()`** — bekommt optionalen `extraContext`-Parameter fuer
`rerun-with-context` Strategie. Dieser wird an `buildTaskImplPrompt()`
weitergegeben.

**`mergeWaveResults()`** — bekommt `direct-write` Fallback: wenn `applyPatch()`
scheitert und die Strategie `direct-write` ist, wird der Patch-Inhalt direkt
via `fs.writeFileSync` geschrieben.

---

## Schritt 5: direct-write Fallback

**Datei:** `src/scheduler.ts` (neue Funktion)

Fuer die Faelle `new-file-exists` und `permission-denied`:

```typescript
export async function applyPatchDirect(
  cwd: string,
  patchPath: string
): Promise<string> {
  // 1. Patch parsen → Zieldateien + Inhalte extrahieren
  // 2. Fuer jede Datei: fs.writeFileSync(path, content, "utf8")
  // 3. Fehler zurueckgeben oder ""
}
```

Einfacher Patch-Parser der `diff --git` Bloecke aufteilt und den `+++`-Pfad
sowie den neuen Datei-Inhalt extrahiert. Nur fuer `new file mode`-Patches
notwendig — bei komplexen Patches (Hunks mit Context) weiterhin `git apply`.

---

## Dateiaenderungen-Uebersicht

| Datei | Aenderung |
|---|---|
| `src/resumeAnalyzer.ts` | **NEU** — `analyzeRunProgress()`, `buildResumePlan()`, Typen |
| `src/parallelPipeline.ts` | `runResumePhase()` refactored: Analyse → Plan → Execute |
| `src/runDir.ts` | Neue Typen exportieren (`ResumeAnalysis`, `ResumePlan`, etc.) |
| `src/scheduler.ts` | `applyPatchDirect()` fuer fs-basiertes Patch-Apply |
| `src/pipelinePhases.ts` | `buildTaskImplPrompt()` bekommt optionalen `extraContext` |
| `src/runCli.ts` | Resume-Handler zeigt Analyse-Uebersicht vor Ausfuehrung |
| `tests/resumeAnalyzer.test.ts` | **NEU** — Tests fuer Analyse + Plan-Logik |
| `tests/pipeline.test.ts` | Bestehende Resume-Tests anpassen |

---

## Implementierungs-Reihenfolge

### Phase A: Analyse-Grundlage
1. Typen definieren (`FailureCategory`, `TaskAnalysis`, `ResumeAnalysis`, etc.)
2. `categorizeFailure()` implementieren + testen
3. `analyzeRunProgress()` implementieren + testen

### Phase B: Plan-Erstellung
4. `decideStrategy()` Entscheidungslogik implementieren + testen
5. `buildResumePlan()` implementieren + testen
6. `formatPlanSummary()` fuer User-Ausgabe

### Phase C: Ausfuehrung
7. `applyPatchDirect()` in scheduler.ts
8. `buildTaskImplPrompt()` erweitern um `extraContext`
9. `runResumePhase()` refactoren: Analyse → Plan → Execute
10. CLI-Handler anpassen fuer Analyse-Ausgabe

### Phase D: Tests + Integration
11. Bestehende Resume-Tests anpassen
12. Neue Tests fuer Analyse + Plan + direct-write
13. Manueller Test mit echtem fehlgeschlagenem Run

---

## Abgrenzung

**In Scope:**
- Fehler-Analyse und -Kategorisierung
- Plan-basierte Resume-Strategie
- direct-write Fallback fuer new-file und Permission-Denied
- Extra-Kontext bei rerun-with-context

**Out of Scope (spaeter):**
- Automatische Encoding-Reparatur (nur Hinweis im Prompt)
- Interaktiver Modus (User waehlt Strategie pro Task)
- Plan-Persistierung (ResumePlan in Datei speichern)
