# AGENTS.md – Projekt-Regelwerk (TypeScript)

## 0. Voraussetzungen (HARD, vor allem anderen)

### 0.1 Vision-First

Bevor Code geschrieben wird, muss eine `plan/VISION.md` existieren, die definiert:

1. **Was** dieses System ist (in 2-3 Sätzen).
2. **Was** dieses System **NICHT** ist (explizite Abgrenzung).
3. **Kernprinzipien** (max 5) — die architekturellen Eigenschaften,
   die das System ausmachen.

Ohne dieses Dokument wird kein Code geschrieben. Kein "ich fang mal an
und die Vision ergibt sich". Die Vision wird definiert, dann gebaut.

Für dieses Projekt: `plan/VISION.md`

### 0.2 Architektur-Tests vor Feature-Code

Bevor das erste Feature implementiert wird, müssen die Architektur-Tests
aus §3.2 existieren und in CI laufen. Sie dürfen initial `skip` sein,
müssen aber **vor dem ersten Merge in main** aktiv und grün sein.

Reihenfolge bei Projektstart:
```
1. `plan/VISION.md` schreiben
2. Architektur-Tests schreiben (rot, aber existent)
3. Minimale Implementierung bis Tests grün
4. Dann erst Features
```

### 0.3 Meta-Regel: Proportionalität

Jede Maßnahme (Abstraktion, Validierung, Konfiguration, Dokumentation) muss im
Verhältnis zum tatsächlichen Nutzen stehen. Code, der nur zur formalen
Regelerfüllung existiert, ist Ballast und wird entfernt.

**Diese Meta-Regel hat Vorrang vor allen folgenden Regeln.**

---

## 1. Architektur-Grenzen (HARD)

Diese Grenzen sind mechanisch und nicht verhandelbar. Sie verhindern
unkontrolliertes Wachstum. Das Vorgänger-Projekt (Python) ist an
unkontrollierter Abstraktions-Proliferation gescheitert: 59 Dateien,
94 Klassen, 13.455 LOC für ein Problem das ~1.500 LOC braucht.
Diese Regeln existieren, damit das nicht wieder passiert.

### 1.1 Größen-Budget

Zwei gegenläufige Grenzen verhindern sowohl Proliferation als auch Monolithen:

- Max **15 `.ts`-Dateien** im Source-Verzeichnis (exkl. Tests, `index.ts`).
- Max **300 LOC** pro Datei.
- Neue Datei → bestehende konsolidieren oder löschen.
- Datei über 300 LOC → splitten, aber Datei-Budget einhalten.
- Ausnahme nur mit expliziter Nutzer-Genehmigung.

Die Kombination erzeugt ein Gesamt-Budget von ~4.500 LOC. Wird es eng,
ist die Antwort weniger Code — nicht mehr Dateien oder größere Dateien.

### 1.2 Klassen-Rechtfertigung

TypeScript bevorzugt Funktionen und Plain Objects. Eine `class` darf nur
existieren, wenn mindestens eines gilt:

1. Sie hat **veränderlichen Zustand**, der über einen Methodenaufruf hinaus lebt.
2. Sie wird an **≥2 Stellen** mit unterschiedlichen Parametern instanziiert.
3. Sie implementiert ein Interface mit **≥2 konkreten Implementierungen** in Produktion.

Alles andere ist eine Funktion oder ein typisiertes Object-Literal.

**Verbotene Klassennamen:** `*Factory`, `*Manager`, `*Builder`, `*Registry`,
`*Handler`, `*Coordinator`, `*Executor`. Wenn du einen dieser Namen brauchst,
ist die Abstraktion falsch — mach es zu einer Funktion.

### 1.3 Abstraktionstiefe

Zwischen Einstiegspunkt (CLI/main) und tatsächlicher Arbeit (LLM-Aufruf,
File-IO) liegen max **3 Funktionsaufrufe**. Wird die Kette länger →
konsolidieren.

```
// ERLAUBT (3 tief):
main() → orchestrate() → callAgent()

// VERBOTEN (7 tief, Vorgänger-Projekt):
main() → Orchestrator → Engine → Coordinator → Manager → Factory → Client
```

### 1.4 Import-Budget

Eine Datei importiert max **5 andere Projekt-Dateien**. Mehr Imports →
zu viele Abhängigkeiten → konsolidieren, nicht noch eine Schicht einfügen.

### 1.5 Config-Rechtfertigung

Kein Wert wird externalisiert (JSON, YAML, ENV) es sei denn:

1. Ein Nutzer hat den Wert **tatsächlich geändert**, ODER
2. Der Wert ist ein **Secret** (API-Key, Passwort).

"Könnte sich mal ändern" ist keine Begründung. Hardcoden bis Beweis vorliegt.

Im Vorgänger-Projekt gab es 20+ YAML-Dateien. Keiner der Werte wurde je
geändert. Das darf nicht wieder passieren.

### 1.6 Interface-Rechtfertigung

Ein Interface darf nur existieren, wenn:

- **≥2 konkrete Implementierungen** in Produktion (nicht nur Tests), ODER
- es eine **Systemgrenze** beschreibt (externe API, LLM-Provider).

Ein Interface mit einer Implementierung ist verbotene Indirektion.

### 1.7 Verbot von Premature Abstraction

Folgendes ist in den ersten 30 Tagen eines Features verboten:

- Generics mit mehr als einem Typ-Parameter.
- Abstrakte Basisklassen.
- Plugin-Systeme oder Registries.
- Event-Emitter-Abstraktionen (nutze direkte Funktionsaufrufe oder
  eine simple Queue).

Erst wenn konkreter Bedarf bewiesen ist (≥2 verschiedene Nutzer des
Abstraktionspunkts), darf abstrahiert werden.

---

## 2. TypeScript-spezifische Regeln (HARD)

### 2.1 Bevorzuge Funktionen und Types

```ts
// BEVORZUGT: Funktion + Type
type PlanResult = { tasks: Task[]; done: boolean }
function plan(event: Event, pool: FactPool): Promise<PlanResult> { ... }

// VERMEIDEN: Klasse für zustandsloses Verhalten
class Conductor {
  plan(event: Event, pool: FactPool): Promise<PlanResult> { ... }
}
```

### 2.2 Typen statt Laufzeit-Checks

TypeScript hat ein Typsystem. Nutze es statt Laufzeit-Validierung:

- `unknown` an Systemgrenzen (API-Responses, User-Input) → Zod o.ä. einmal parsen.
- Danach: Typen vertrauen. Keine `typeof`/`instanceof`-Checks in internen Funktionen.
- Kein `any` ohne Kommentar warum.

### 2.3 Fehlerbehandlung

- Systemgrenzen: Errors fangen und typisiert weiterwerfen.
- Interne Funktionen: Errors durchlassen. Kein defensives try/catch
  in jeder Funktion.
- Keine leeren catch-Blöcke. Nie.

### 2.4 Kontrollfluss

- Max **15 Statements** pro Funktion, max **3 Verschachtelungsebenen**.
- Early Returns für Guard-Clauses sind erlaubt und bevorzugt (TypeScript-Idiom).
- Keine verschachtelten Funktionsdefinitionen (Closures als Callbacks ausgenommen).

### 2.5 Keine Barrel-Exports

Keine `index.ts` die nur re-exportiert. Direkt aus der Quelldatei importieren.
Barrel-Files verstecken Abhängigkeiten und machen Tree-Shaking kaputt.

---

## 3. Projekt-Architektur: Vision-Alignment (HARD)

Das System ist ein **autonomes Entwicklerteam** (siehe `plan/VISION.md`).
Jede Architektur-Entscheidung wird gegen die Vision geprüft.

### 3.1 Verbotene Muster (aus dem Vorgänger-Projekt gelernt)

| Muster | Warum verboten | Was stattdessen |
|--------|---------------|-----------------|
| `for i in range(max_iterations)` | Deterministische Batch-Loop, widerspricht Vision §2 | Async Event-Loop mit `while (!done)` |
| Synchroner Conductor-Aufruf der alles blockiert | Hub-and-Spoke, widerspricht Vision §3.2 | Non-blocking: Conductor reagiert auf Events |
| Ergebnisse erst nach Sammelphase sichtbar | Batch-Denken, widerspricht Vision §3.1 | Ergebnis sofort per Event verfügbar |
| Alle Kommunikation durch Conductor geroutet | Flaschenhals, widerspricht Vision §5.1 | Agent-zu-Agent-Events, Conductor wird informiert |
| Gesamter Kontext in Conductor-Prompt serialisiert | Token-Verschwendung, widerspricht Vision §6.4 | Gezieltes Kontext-Filtering pro Agent |

### 3.2 Architektur-Tests als CI-Gate (HARD)

Architektur wird nicht durch Disziplin geschützt, sondern durch Tests.
`tests/architecture/` enthält drei Kategorien, die in CI bei jedem Push laufen:

**Verhaltens-Tests** — prüfen Vision-Properties zur Laufzeit:
```ts
test("agent arbeitet während conductor denkt")
test("agent sendet direkte nachricht an anderen agent")
test("ergebnis sofort verfügbar, nicht nach sammelphase")
test("keine feste iterationsschleife")
test("conductor blockiert keine agent-ausführung")
```

**Struktur-Tests** — prüfen Code statisch gegen verbotene Muster:
```ts
test("keine synchrone iterations-schleife im orchestrator")
test("kein Promise.all auf agent-ergebnisse (= sammelphase)")
test("keine verbotenen klassennamen (*Factory, *Manager, ...)")
test("budget: max 15 source-dateien")
test("budget: keine datei über 300 LOC")
```

**Dependency-Tests** — prüfen Abhängigkeits-Grenzen:
```ts
test("import-budget: max 5 projekt-imports pro datei")
test("keine zirkulären abhängigkeiten")
```

Regeln:
- Kein PR wird gemergt solange ein Architektur-Test rot ist.
- Architektur-Tests dürfen **nicht gelöscht oder disabled** werden ohne
  explizite Nutzer-Genehmigung.
- Ein Bugfix der einen Architektur-Test bricht, ist kein akzeptabler Bugfix.
  Der Bug muss auf einem Weg gefixt werden, der die Vision einhält.

---

## 4. Entwicklungs-Workflow (HARD)

### 4.1 Analyse vor Implementierung

Vor jeder nicht-trivialen Änderung:

1. Betroffenen Code **lesen** (nicht annehmen).
2. Gegen Architektur-Grenzen (§1) prüfen: wird ein Budget überschritten?
3. Gegen Vision (§3) prüfen: driftet die Änderung ab?
4. Dann implementieren.

### 4.2 Bugfix-Methodik

1. Reproduzieren mit konkretem Input.
2. Ursache identifizieren (Datei, Zeile, Bedingung).
3. Test schreiben der rot ist.
4. Minimalen Fix implementieren → Test grün.
5. Keine Refactorings im selben Commit.

### 4.3 Commits

- Ein Commit = eine logische Änderung.
- Nie `git add .` oder `git add -A`.
- Nie `--force`, `--hard`, `--no-verify` ohne explizite Genehmigung.
- Format: `<bereich>: <was wurde gemacht>`

### 4.4 Checkpoint-Fragen

Vor jedem Phasenübergang (Analyse→Impl, Impl→Commit):

1. Löst die Änderung das Problem?
2. Ist es die **einfachste** Lösung?
3. Bleiben alle Architektur-Grenzen (§1) eingehalten?
4. Passt die Änderung zur Vision (§3)?
5. Ist der Diff minimal?

Bei Unsicherheit: **stoppen und eskalieren**, nicht weiterarbeiten.

---

## 5. Verify-in-Code (HARD)

- Keine Aussagen über Code ohne ihn gelesen zu haben.
- Keine Empfehlungen basierend auf allgemeinem Wissen statt Projektcode.
- Bei Unsicherheit: sagen was unklar ist, nicht raten.

---

## 6. Kurzkommandos

| Kommando | Bedeutung |
|----------|-----------|
| `sync`   | Commit → `git pull --rebase` → bei Konflikten stoppen → sonst push |
| `check`  | `npm test` + `tsc --noEmit` → Ergebnis melden |
| `status` | `git status` + `git diff --stat` + offene Findings |
| `review` | Analyse der Änderungen mit strukturierten Findings |
| `budget` | Datei-Count + LOC/Datei + Klassen-Count ausgeben, Verstöße markieren |
