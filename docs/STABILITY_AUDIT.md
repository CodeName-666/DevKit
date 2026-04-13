# Stability Audit — DevKit Parallel Pipeline

Stand: 2026-03-24

---

## Zusammenfassung

Das Parallel-Pipeline-System hat **4 kritische**, **6 hohe** und **7 mittlere** Stabilitaetsrisiken.
Die drei gefaehrlichsten Bereiche sind:

1. **waves.json-Handling** — Race Conditions + fehlende Atomaritaet
2. **Git-Worktree-Lifecycle** — kein idempotentes Create, unzuverlaessiges Cleanup
3. **Fehlende Error Boundaries** — JSON.parse ohne try/catch, unkontrollierte Exceptions

---

## Kritisch — Datenverlust oder dauerhaft blockierte Runs

### 1.1 Race Condition bei waves.json-Schreibzugriffen

- **Datei:** `src/parallelPipeline.ts:210-223`
- **Ausloeser:** Mehrere parallele Tasks werden fast gleichzeitig fertig
- **Effekt:** Beide lesen waves.json in Memory, aendern ihren Task-Record, schreiben zurueck.
  Der zweite Write ueberschreibt die Aenderung des ersten. Task-Status geht verloren.
- **Fix:** Atomare Read-Modify-Write-Operationen mit File-Lock oder zentraler State-Queue

### 1.2 Git Worktree bleibt haengen bei Retry

- **Status:** **DONE**

- **Datei:** `src/scheduler.ts:184-190`
- **Ausloeser:** Task schlaegt fehl, Cleanup scheitert (Windows File Lock), User fuehrt Resume aus
- **Effekt:** `git worktree add` blockiert mit "worktree already exists".
  Manuelles `git worktree remove --force` noetig.
- **Fix:** Vor `add` pruefen ob Worktree existiert. Falls ja: `remove --force` + neu anlegen.

### 1.3 Git Lock-Dateien bei Prozess-Crash

- **Status:** **DONE**

- **Datei:** `src/scheduler.ts` (kein Signal-Handler vorhanden)
- **Ausloeser:** SIGKILL, Stromausfall, Task-Manager Kill
- **Effekt:** `.git/worktrees/<taskId>/locked` bleibt bestehen.
  Alle zukuenftigen Worktree-Operationen fuer diesen Task scheitern.
- **Fix:** Process-Exit-Handler (`process.on("exit", ...)`) der Worktrees aufraumt.

### 1.4 isPatchApplied() False Negatives

- **Status:** **DONE**

- **Datei:** `src/scheduler.ts`
- **Ausloeser:** Patch wurde teilweise angewendet (einige Hunks applied, andere nicht)
- **Effekt:** `git apply --check --reverse` gibt `exitCode !== 0` zurueck.
  Code interpretiert das als "nicht applied" und versucht erneut zu applyen → Merge-Konflikt.
- **Fix:** Neue Funktion `checkPatchApplyState` liefert Tri-State (`applied`/`unapplied`/`partial`/`missing`)
  via Reverse- plus Forward-Check. `mergeWaveResults` nutzt den Tri-State und meldet "partial" explizit
  als manuelle Konfliktaufloesung, statt blind `applyPatch` aufzurufen.

---

## Hoch — Crashes oder falsche Ergebnisse

### 2.1 JSON.parse ohne try/catch bei waves.json

- **Status:** **DONE**

- **Datei:** `src/runDir.ts:173` (`readParallelState()`)
- **Ausloeser:** waves.json existiert aber ist korrupt (partieller Write nach Crash)
- **Effekt:** `JSON.parse()` wirft unkontrolliert. CLI crasht mit Stack-Trace.
  Resume ist unmoeglich bis die Datei manuell repariert wird.
- **Fix:** try/catch um JSON.parse, bei Fehler `null` zurueckgeben oder Recovery-Logik.

### 2.2 JSON.parse ohne try/catch bei manifest.json

- **Status:** **DONE**

- **Datei:** `src/runDir.ts:151` (`loadManifest()`)
- **Ausloeser:** Korrupte manifest.json (partieller Write, manueller Edit)
- **Effekt:** CLI crasht bei jedem Befehl der den Manifest laedt.
  Kein `devkit history`, kein `devkit resume` mehr moeglich.
- **Fix:** try/catch, bei Fehler leeres Manifest zurueckgeben + Warnung.

### 2.3 writeFileSync fuer waves.json ist nicht atomar

- **Status:** **DONE**

- **Datei:** `src/runDir.ts:169` (`writeParallelState()`)
- **Ausloeser:** Crash oder Stromausfall waehrend dem Write
- **Effekt:** Halbes JSON auf Disk. Resume scheitert mit Parse-Fehler.
- **Fix:** Write-to-temp + Rename-Pattern:
  ```typescript
  writeFileSync(path + ".tmp", data, "utf8");
  renameSync(path + ".tmp", path);
  ```

### 2.4 Worktree-Cleanup scheitert still

- **Datei:** `src/scheduler.ts:292-294`
- **Ausloeser:** `cleanupWorktree()` im finally-Block faengt Fehler und loggt sie nur
- **Effekt:** Orphaned Worktrees sammeln sich an. Disk fuellt sich ueber Zeit.
  Kein automatischer Cleanup-Mechanismus.
- **Fix:** Cleanup-Retry mit `--force`. Periodischer Cleanup-Job bei `devkit resume`.

### 2.5 Subprocess-Zombies bei SIGINT

- **Status:** **DONE**

- **Datei:** `src/subprocess.ts:88-93`
- **Ausloeser:** User drueckt Ctrl+C, Agent-Prozess reagiert nicht auf SIGTERM
- **Effekt:** Nach 250ms SIGTERM, aber kein SIGKILL-Fallback. Zombie-Prozesse bleiben.
  Bei mehreren abgebrochenen Runs: viele Zombie-Children.
- **Fix:** SIGKILL nach zweitem Timeout (z.B. 2s nach SIGTERM).

### 2.6 storeWaveResults() kann mid-function crashen

- **Status:** **DONE**

- **Datei:** `src/parallelPipeline.ts:90`
- **Ausloeser:** Task-ID im Result existiert nicht im State (Inkonsistenz)
- **Effekt:** `getParallelTaskRecord()` wirft. Exception propagiert unkontrolliert.
  State nur teilweise aktualisiert. Naechster `writeParallelState()` schreibt inkonsistenten Zustand.
- **Fix:** Defensive Pruefung vor `getParallelTaskRecord()` oder try/catch pro Task.

### 2.7 applyPatch() maskiert echte Fehler

- **Status:** **DONE**

- **Datei:** `src/scheduler.ts:260-265`
- **Ausloeser:** Erster `git apply` scheitert (z.B. Permission Denied),
  Fallback `--3way` scheitert mit anderem Fehler
- **Effekt:** Nur zweiter Fehler wird zurueckgegeben.
  Resume-Analyzer waehlt falsche Recovery-Strategie (z.B. "merge-conflict" statt "permission-denied").
- **Fix:** Beide Fehlermeldungen aggregieren und zurueckgeben.

---

## Mittel — Edge Cases die gelegentlich auftreten

### 3.1 WSL-Erkennung unvollstaendig

- **Status:** **DONE**

- **Datei:** `src/scheduler.ts` (zentrale Helper) + Importe in `pipelinePhases.ts`, `parallelPipeline.ts`, `resumeAnalyzer.ts`
- **Ausloeser:** WSL ohne `WSL_DISTRO_NAME` Environment-Variable (aeltere WSL, Custom-Setups)
- **Effekt:** Runtime als "native" erkannt. `claude` wird direkt aufgerufen statt via `cmd.exe`.
  Falls nicht im PATH: "command not found".
- **Fix:** Shared `resolveCliRuntime`/`isWslRuntime` in `scheduler.ts` prueft zusaetzlich `WSL_INTEROP`
  und `/proc/version` (regex `microsoft|wsl`). Ergebnis wird gecached. Vier duplizierte Call-Sites
  ersetzt.

### 3.2 cmd.exe-Arguments nicht escaped

- **Status:** **DONE**

- **Datei:** `src/agents/index.ts:98`
- **Ausloeser:** Sonderzeichen (Quotes, Klammern) in CLI-Argumenten
- **Effekt:** `getCommandString()` joined mit Spaces ohne Escaping.
  cmd.exe parst falsch, Agent bekommt falsche Argumente.
- **Fix:** Shell-Escaping fuer cmd.exe Argumente.

### 3.3 stdin-Pipe-Fehler nicht erkannt

- **Status:** **DONE**

- **Datei:** `src/subprocess.ts:110-115`
- **Ausloeser:** Child-Prozess schliesst stdin bevor alle Daten gesendet wurden (Agent beendet sich sofort)
- **Effekt:** Restliche Prompt-Daten gehen verloren. Agent erhaelt unvollstaendigen Prompt.
  Antwort ist unbrauchbar.
- **Fix:** Error-Event-Handler auf stdin-Stream registrieren.

### 3.4 Direct-Write normalisiert keine Line-Endings

- **Status:** **DONE**

- **Datei:** `src/resumeAnalyzer.ts:165-189`
- **Ausloeser:** Patch auf Unix generiert (LF), auf Windows angewendet (CRLF erwartet)
- **Effekt:** Geschriebene Datei hat gemischte Line-Endings. Nachfolgende Patches scheitern.
- **Fix:** Line-Endings nach Extraktion normalisieren.

### 3.5 applyTaskPatchDirect() schreibt Datei vor State-Update

- **Status:** **DONE**

- **Datei:** `src/resumeAnalyzer.ts`
- **Ausloeser:** File-Write gelingt, aber `getParallelTaskRecord()` wirft danach
- **Effekt:** Dateien geschrieben, State nicht aktualisiert.
  Naechstes Resume applied den Patch nochmal → doppelter Inhalt moeglich.
- **Fix:** `getParallelTaskRecord` wird jetzt VOR dem `applyPatchDirect`-File-Write aufgerufen.
  Bei fehlendem State-Record wird abgebrochen und ins merge-log geschrieben, ohne dass Dateien
  angefasst werden.

### 3.6 Wave-Index ohne Bounds-Check

- **Status:** **DONE**

- **Datei:** `src/resumeAnalyzer.ts:89`
- **Ausloeser:** Task referenziert Wave 10, aber nur 5 Waves im State (korrupte Daten)
- **Effekt:** `state.waves[9]` gibt `undefined` zurueck. Aktuell sicher durch Optional-Chaining,
  aber fragil bei zukuenftigen Aenderungen.
- **Fix:** Expliziter Bounds-Check mit Warnung.

### 3.7 Template-Variable fehlt → leerer String ohne Warnung

- **Status:** **DONE**

- **Datei:** `src/config/loader.ts`
- **Ausloeser:** Typo in Template-Variable oder fehlende Variable im Context
- **Effekt:** Variable wird als leerer String gerendert. Prompt ist unvollstaendig.
  Agent bekommt malformed Prompt, produziert unbrauchbares Ergebnis.
- **Fix:** Warning loggen wenn Template-Variable nicht aufgeloest werden kann.

---

## Priorisierte Fix-Reihenfolge

### Phase 1: Sofort (verhindert Datenverlust)

| # | Fix | Aufwand | Betroffene Issues |
|---|-----|---------|-------------------|
| 1 | ~~Atomare Writes fuer waves.json und manifest.json (temp+rename)~~ | Klein | 1.1, 2.3 | **DONE** |
| 2 | ~~try/catch um alle JSON.parse-Aufrufe in runDir.ts~~ | Klein | 2.1, 2.2 | **DONE** |
| 3 | ~~Idempotentes Worktree-Create (pruefen + force-remove + neu)~~ | Klein | 1.2 | **DONE** |

### Phase 2: Kurzfristig (verhindert blockierte Runs)

| # | Fix | Aufwand | Betroffene Issues |
|---|-----|---------|-------------------|
| 4 | ~~Process-Exit-Handler fuer Worktree-Cleanup~~ | Mittel | 1.3, 2.4 | **DONE** |
| 5 | ~~SIGKILL-Fallback nach Timeout in subprocess.ts~~ | Klein | 2.5 | **DONE** |
| 6 | ~~Defensive Guards in storeWaveResults()~~ | Klein | 2.6 | **DONE** |
| 7 | ~~Beide Fehlermeldungen in applyPatch() aggregieren~~ | Klein | 2.7 | **DONE** |

### Phase 3: Mittelfristig (Edge-Case-Haertung)

| # | Fix | Aufwand | Betroffene Issues |
|---|-----|---------|-------------------|
| 8 | ~~stdin Error-Handler in subprocess.ts~~ | Klein | 3.3 | **DONE** |
| 9 | ~~cmd.exe Argument-Escaping~~ | Mittel | 3.2 | **DONE** |
| 10 | ~~Line-Ending-Normalisierung in Direct-Write~~ | Klein | 3.4 | **DONE** |
| 11 | ~~Bounds-Checks und Template-Warnungen~~ | Klein | 3.6, 3.7 | **DONE** |
