# Entwicklungsplan: Live-Test Plan-Erzeugung

## Ziel und Kontext

### Ziel
Verifizieren, dass die Plan-Erzeugungs-Pipeline des DevKit CLI korrekt funktioniert, indem ein Live-Test durchgeführt wird, der den kompletten Workflow von CLI-Aufruf bis zur Erstellung der `plan.md` Datei validiert.

### Kontext
Das DevKit CLI ist ein Zwei-Schritt-Automatisierungssystem:
1. **Planungsphase**: Claude Code erstellt einen strukturierten Plan (`plan.md`)
2. **Implementierungsphase**: Codex CLI setzt den Plan um

Die Plan-Erzeugung ist der kritische erste Schritt dieser Pipeline. Ein Live-Test stellt sicher, dass:
- Das Run-Verzeichnis korrekt erstellt wird
- Der Prompt für Claude Code korrekt formatiert ist
- Die Subprocess-Kommunikation funktioniert
- Die `plan.md` Datei am erwarteten Pfad erstellt wird

### Projektarchitektur
```
DevKit CLI Pipeline:
┌─────────────┐     ┌──────────────┐     ┌─────────────┐
│ devkit run  │ ──▶ │ Claude Code  │ ──▶ │  plan.md    │
│   "task"    │     │  (Planung)   │     │  (Output)   │
└─────────────┘     └──────────────┘     └─────────────┘
                           │
                           ▼
                    ┌──────────────┐
                    │  Codex CLI   │
                    │   (Impl.)    │
                    └──────────────┘
```

---

## Betroffene Dateien

### Zu lesende Dateien (Verständnis)
| Datei | Zweck |
|-------|-------|
| `src/pipeline.ts` | Hauptlogik der Plan-Erzeugung |
| `src/runDir.ts` | Verzeichnis-Erstellung für Runs |
| `src/prompt.ts` | Prompt-Konstruktion für Claude Code |
| `src/subprocess.ts` | Prozess-Spawning |
| `src/runCli.ts` | CLI-Kommando-Handler |
| `tests/pipeline.test.ts` | Bestehende Unit-Tests |

### Zu ändernde Dateien
| Datei | Änderung |
|-------|----------|
| `tests/pipeline.test.ts` | Optional: Zusätzliche Live-Test-Cases |

### Zu erstellende Dateien
| Datei | Zweck |
|-------|-------|
| `tests/live/plan-generation.test.ts` | Live-Integration-Test für Plan-Erzeugung |
| `.agent/run/<timestamp>/plan.md` | Generierte Plan-Datei (Runtime-Output) |

---

## Schritt-für-Schritt Implementierung

### Schritt 1: Test-Umgebung vorbereiten

**Aktion**: Sicherstellen, dass alle Abhängigkeiten installiert und das Projekt kompiliert ist.

**Technische Details**:
```bash
# Im Projektverzeichnis
npm install
npm run build
npm run typecheck
```

**Validierung**:
- `dist/` Verzeichnis enthält kompilierte `.js` Dateien
- Keine TypeScript-Fehler
- Alle Dependencies in `node_modules/`

---

### Schritt 2: Bestehende Unit-Tests ausführen

**Aktion**: Verifizieren, dass alle existierenden Tests grün sind.

**Technische Details**:
```bash
npm test
```

**Erwartete Ergebnisse**:
- `tests/cli.test.ts` - 7 Tests bestanden
- `tests/pipeline.test.ts` - 6 Tests bestanden
- `tests/runDir.test.ts` - 5 Tests bestanden
- `tests/subprocess.test.ts` - 6 Tests bestanden
- `tests/prompt.test.ts` - 4 Tests bestanden
- `tests/architecture/*.test.ts` - Alle bestanden

---

### Schritt 3: Live-Test-Datei erstellen

**Aktion**: Neuen Integration-Test für Live-Szenario erstellen.

**Technische Details**:

Erstelle `tests/live/plan-generation.test.ts`:
```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { runPipeline } from '../../src/pipeline.js';

describe('Live Plan Generation', () => {
  const testTask = 'Erstelle eine einfache Hello-World Funktion';
  const testCwd = process.cwd();
  let runResult: { success: boolean; runId?: string; planPath?: string };

  // Hinweis: Dieser Test benötigt installierte Claude CLI
  // Überspringen wenn nicht verfügbar
  beforeAll(async () => {
    // Prüfe ob claude CLI verfügbar
    const { execSync } = await import('node:child_process');
    try {
      execSync('claude --version', { stdio: 'pipe' });
    } catch {
      console.log('Claude CLI nicht verfügbar - Test wird übersprungen');
      return;
    }
  });

  it('sollte Run-Verzeichnis erstellen', async () => {
    // Führe nur ersten Teil der Pipeline aus (bis Plan-Erstellung)
    // ... Test-Implementierung
  });

  it('sollte plan.md Datei erzeugen', async () => {
    // Prüfe ob plan.md existiert und Inhalt hat
    // ... Test-Implementierung
  });

  it('sollte valide Markdown-Struktur haben', async () => {
    // Prüfe Markdown-Format der plan.md
    // ... Test-Implementierung
  });
});
```

**Dateistruktur-Änderung**:
```
tests/
├── live/                    ← NEU
│   └── plan-generation.test.ts
├── cli.test.ts
├── pipeline.test.ts
└── ...
```

---

### Schritt 4: Mock-freien Subprocess-Test durchführen

**Aktion**: Test ohne Mocks ausführen, um echte Claude Code Interaktion zu prüfen.

**Technische Details**:
```typescript
// In tests/live/plan-generation.test.ts
import { runSubprocess } from '../../src/subprocess.js';

it('sollte Claude Code erfolgreich aufrufen', async () => {
  const result = await runSubprocess({
    command: 'claude',
    args: ['--version'],
    cwd: testCwd,
  });

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toContain('claude');
});
```

---

### Schritt 5: End-to-End Pipeline-Test

**Aktion**: Komplette Pipeline mit echtem Claude Code ausführen.

**Technische Details**:
```typescript
it('sollte komplette Plan-Erzeugung durchführen', async () => {
  const task = 'Teste die Plan-Erzeugung';

  const result = await runPipeline(task, testCwd);

  // Erwartungen
  expect(result.success).toBe(true);
  expect(result.runId).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
  expect(result.planPath).toBeDefined();
  expect(existsSync(result.planPath!)).toBe(true);

  // Plan-Inhalt prüfen
  const planContent = readFileSync(result.planPath!, 'utf-8');
  expect(planContent.length).toBeGreaterThan(100);
  expect(planContent).toContain('#'); // Markdown-Header
});
```

---

### Schritt 6: Fehlerszenarien testen

**Aktion**: Edge-Cases und Fehlerfälle validieren.

**Technische Details**:
```typescript
describe('Fehlerszenarien', () => {
  it('sollte bei ungültigem Verzeichnis fehlschlagen', async () => {
    const result = await runPipeline('test', '/nicht/existent');
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });

  it('sollte bei leerem Task fehlschlagen', async () => {
    const result = await runPipeline('', testCwd);
    expect(result.success).toBe(false);
  });
});
```

---

### Schritt 7: Cleanup und Validierung

**Aktion**: Test-Artefakte bereinigen und finale Validierung.

**Technische Details**:
```typescript
afterAll(() => {
  // Bereinige Test-Run-Verzeichnisse
  const agentDir = join(testCwd, '.agent', 'run');
  // Optional: Lösche nur Test-Runs, behalte echte
});
```

---

## Technische Details pro Schritt

| Schritt | Komponente | API/Funktion | Erwartetes Ergebnis |
|---------|------------|--------------|---------------------|
| 1 | Build | `npm run build` | Kompilierte JS in `dist/` |
| 2 | Tests | `npm test` | Alle 28+ Tests grün |
| 3 | Test-Datei | `tests/live/*.ts` | Neue Test-Suite |
| 4 | Subprocess | `runSubprocess()` | Exit-Code 0 |
| 5 | Pipeline | `runPipeline()` | `plan.md` erstellt |
| 6 | Fehler | Error-Handling | Graceful Failure |
| 7 | Cleanup | `afterAll()` | Keine Test-Artefakte |

### Relevante Code-Stellen

**Pipeline-Orchestrierung** (`src/pipeline.ts:40-80`):
```typescript
export async function runPipeline(task: string, cwd: string): Promise<PipelineResult> {
  // 1. Run-Verzeichnis erstellen
  const runDir = await createRunDir(cwd);

  // 2. Claude Code für Plan-Erzeugung
  const planPrompt = buildPlanPrompt(task, runDir.planPath);
  const claudeResult = await runSubprocess({
    command: 'claude',
    args: ['--print'],
    stdin: planPrompt,
    cwd,
  });

  // 3. Validierung
  if (!existsSync(runDir.planPath)) {
    return { success: false, error: 'Plan nicht erstellt' };
  }

  // 4. Codex für Implementierung (optional im Test)
  // ...
}
```

**Run-Verzeichnis** (`src/runDir.ts:10-25`):
```typescript
export async function createRunDir(cwd: string): Promise<RunDir> {
  const timestamp = formatTimestampId();
  const basePath = join(cwd, '.agent', 'run', timestamp);
  await mkdir(basePath, { recursive: true });

  return {
    basePath,
    planPath: join(basePath, 'plan.md'),
  };
}
```

---

## Abnahmekriterien

### Funktionale Kriterien

| # | Kriterium | Prüfung | Status |
|---|-----------|---------|--------|
| 1 | Run-Verzeichnis wird erstellt | Verzeichnis `.agent/run/<timestamp>/` existiert | ⬜ |
| 2 | Timestamp-Format korrekt | Format `YYYY-MM-DD_HH-mm-ss` | ⬜ |
| 3 | plan.md wird erzeugt | Datei existiert und ist nicht leer | ⬜ |
| 4 | Markdown-Struktur valide | Enthält Header (`#`) und Abschnitte | ⬜ |
| 5 | Claude Code wird aufgerufen | Subprocess startet ohne Fehler | ⬜ |
| 6 | Fehlerbehandlung funktioniert | Fehler werden graceful behandelt | ⬜ |

### Nicht-funktionale Kriterien

| # | Kriterium | Grenzwert | Status |
|---|-----------|-----------|--------|
| 1 | Test-Ausführungszeit | < 60 Sekunden (ohne Claude) | ⬜ |
| 2 | Keine Memory-Leaks | Konstanter Speicherverbrauch | ⬜ |
| 3 | Keine offenen Handles | Alle Prozesse beendet | ⬜ |
| 4 | Architektur-Compliance | Alle Architektur-Tests grün | ⬜ |

### Test-Abdeckung

| Test-Typ | Anzahl | Bestanden |
|----------|--------|-----------|
| Unit-Tests (bestehend) | 28 | ⬜ |
| Live-Integration-Tests | 5-7 | ⬜ |
| Architektur-Tests | 3 | ⬜ |

### Definition of Done

- [ ] Alle bestehenden Tests laufen grün (`npm test`)
- [ ] Live-Test-Suite erstellt und dokumentiert
- [ ] Plan-Erzeugung erfolgreich durchgeführt
- [ ] `plan.md` enthält validen Markdown-Inhalt
- [ ] Fehlerszenarien getestet
- [ ] Keine TypeScript-Fehler (`npm run typecheck`)
- [ ] Architektur-Budget eingehalten

---

## Ausführungskommandos

```bash
# 1. Projekt bauen
npm run build

# 2. Alle Tests ausführen
npm test

# 3. Nur Live-Tests ausführen
npm test tests/live/

# 4. Manueller Live-Test via CLI
npx devkit run "Teste die Plan-Erzeugung"

# 5. Generierte Plan-Datei prüfen
cat .agent/run/*/plan.md
```

---

## Risiken und Mitigationen

| Risiko | Wahrscheinlichkeit | Mitigation |
|--------|-------------------|------------|
| Claude CLI nicht installiert | Mittel | Test überspringen mit `skip` |
| Netzwerk-Timeout | Niedrig | Timeout erhöhen, Retry-Logik |
| Rate-Limiting | Niedrig | Tests nicht parallelisieren |
| Unerwartetes Plan-Format | Mittel | Flexible Validierung |

---

*Erstellt: 2026-02-27_15-06-13*
*DevKit CLI v0.1.0*
