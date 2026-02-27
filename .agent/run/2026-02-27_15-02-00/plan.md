# Entwicklungsplan: Smoke Test – Claude via cmd bridge

## Ziel und Kontext

### Ziel
Implementierung eines Smoke Tests, der verifiziert, dass die Claude CLI korrekt über die `cmd.exe`-Brücke aufgerufen wird. Dies ist besonders relevant für Windows- und WSL-Umgebungen.

### Kontext
DevKit ist eine TypeScript CLI, die Claude Code (Planungsagent) und Codex CLI (Implementierungsagent) als Subprozesse orchestriert. In `src/pipeline.ts` existiert bereits eine `cmd.exe`-Brücke, die Claude über `cmd.exe /d /s /c` aufruft, wenn WSL erkannt wird. Diese Brücke muss durch einen Smoke Test abgesichert werden.

### Warum ein Smoke Test?
- Sicherstellen, dass der `cmd.exe`-Pfad korrekt funktioniert
- Regression-Schutz bei Änderungen am Subprocess-Handling
- Validierung der korrekten Argumentübergabe an `cmd.exe`
- Verifizierung der stdin-Weiterleitung durch die Brücke

---

## Betroffene Dateien

### Zu lesen (Referenz)
| Datei | Zweck |
|-------|-------|
| `src/pipeline.ts` | Enthält `shouldUseWindowsClaudeCli()` und `runClaudePlanningStep()` |
| `src/subprocess.ts` | Generischer Subprocess-Wrapper |
| `tests/architecture/behavior.test.ts` | Vorhandene Smoke-Test-Muster |
| `tests/pipeline.test.ts` | Bestehende Pipeline-Tests als Referenz |

### Zu ändern
| Datei | Änderung |
|-------|----------|
| `src/pipeline.ts` | Export von `shouldUseWindowsClaudeCli` für Testbarkeit (optional) |

### Zu erstellen
| Datei | Beschreibung |
|-------|--------------|
| `tests/smoke/claude-cmd-bridge.test.ts` | Neuer Smoke Test für cmd.exe-Brücke |

---

## Schritt-für-Schritt Implementierung

### Schritt 1: Test-Verzeichnis erstellen
**Aktion:** Erstelle `tests/smoke/` Verzeichnis

**Technische Details:**
```bash
mkdir tests/smoke
```

**Begründung:** Smoke Tests werden von Unit-/Integrationstests getrennt gehalten, um schnelle Ausführung und klare Verantwortlichkeiten zu gewährleisten.

---

### Schritt 2: Testbarkeit der Plattform-Erkennung sicherstellen

**Aktion:** Prüfen, ob `shouldUseWindowsClaudeCli()` exportiert ist

**Technische Details:**
In `src/pipeline.ts` muss die Funktion exportiert oder testbar gemacht werden:

```typescript
// Option A: Direkter Export (empfohlen)
export function shouldUseWindowsClaudeCli(): boolean {
  return process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME);
}

// Option B: Dependency Injection (falls Option A architekturwidrig)
// → Übergabe einer Plattform-Check-Funktion als Parameter
```

**Entscheidungskriterium:**
- Option A wenn die Funktion bereits exportiert ist
- Option B nur wenn AGENTS.md explizit gegen Exports spricht

---

### Schritt 3: Smoke Test implementieren

**Aktion:** Erstelle `tests/smoke/claude-cmd-bridge.test.ts`

**Technische Details:**

```typescript
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Mock subprocess vor Import
vi.mock("../../src/subprocess", () => ({
  runSubprocess: vi.fn(),
}));

import { runPipeline } from "../../src/pipeline";
import { runSubprocess } from "../../src/subprocess";

const runSubprocessMock = vi.mocked(runSubprocess);

describe("Smoke: Claude via cmd bridge", () => {
  let testDir: string;
  const originalPlatform = process.platform;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    testDir = mkdtempSync(join(tmpdir(), "devkit-smoke-"));
    vi.resetAllMocks();
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
    Object.defineProperty(process, "platform", { value: originalPlatform });
    process.env = originalEnv;
  });

  test("verwendet cmd.exe Brücke wenn WSL erkannt wird", async () => {
    // Arrange: Simuliere WSL-Umgebung
    Object.defineProperty(process, "platform", { value: "linux" });
    process.env.WSL_DISTRO_NAME = "Ubuntu";

    let capturedCommand: string | undefined;
    let capturedArgs: string[] | undefined;

    runSubprocessMock.mockImplementation(async (options) => {
      if (!capturedCommand) {
        capturedCommand = options.command;
        capturedArgs = options.args;
      }

      // Simuliere erfolgreiche Claude-Ausführung
      const planPath = join(testDir, ".agent", "run");
      // Plan-Datei muss geschrieben werden
      writeFileSync(
        join(planPath, "plan.md"),
        "# Plan\n\nDummy plan for smoke test"
      );

      return { exitCode: 0, stdout: "", stderr: "" };
    });

    // Act
    await runPipeline("Test Aufgabe", testDir);

    // Assert
    expect(capturedCommand).toBe("cmd.exe");
    expect(capturedArgs).toContain("/d");
    expect(capturedArgs).toContain("/s");
    expect(capturedArgs).toContain("/c");
    expect(capturedArgs?.some((arg) => arg.includes("claude"))).toBe(true);
  });

  test("übergibt Prompt korrekt via stdin an cmd.exe Brücke", async () => {
    // Arrange
    Object.defineProperty(process, "platform", { value: "linux" });
    process.env.WSL_DISTRO_NAME = "Ubuntu";

    let capturedStdin: string | undefined;

    runSubprocessMock.mockImplementation(async (options) => {
      if (options.stdin && !capturedStdin) {
        capturedStdin = options.stdin;
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    // Act
    await runPipeline("Implementiere Feature XYZ", testDir);

    // Assert
    expect(capturedStdin).toBeDefined();
    expect(capturedStdin).toContain("Implementiere Feature XYZ");
  });

  test("verwendet direkten Claude-Aufruf ohne WSL", async () => {
    // Arrange: Keine WSL-Umgebung
    Object.defineProperty(process, "platform", { value: "win32" });
    delete process.env.WSL_DISTRO_NAME;

    let capturedCommand: string | undefined;

    runSubprocessMock.mockImplementation(async (options) => {
      if (!capturedCommand) {
        capturedCommand = options.command;
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    // Act
    await runPipeline("Test Aufgabe", testDir);

    // Assert
    expect(capturedCommand).toBe("claude");
    expect(capturedCommand).not.toBe("cmd.exe");
  });

  test("cmd.exe Brücke überträgt Exit-Code korrekt", async () => {
    // Arrange
    Object.defineProperty(process, "platform", { value: "linux" });
    process.env.WSL_DISTRO_NAME = "Ubuntu";

    runSubprocessMock.mockResolvedValueOnce({
      exitCode: 1,
      stdout: "",
      stderr: "Claude error via cmd bridge",
    });

    // Act
    const result = await runPipeline("Failing task", testDir);

    // Assert
    expect(result.success).toBe(false);
  });
});
```

---

### Schritt 4: Test ausführen und validieren

**Aktion:** Smoke Test in CI integrieren und lokal ausführen

**Technische Details:**

```bash
# Lokale Ausführung
npm test -- tests/smoke/claude-cmd-bridge.test.ts

# Oder über npm script (falls vorhanden)
npm run test:smoke
```

**Erwartete Ausgabe:**
```
 ✓ tests/smoke/claude-cmd-bridge.test.ts (4 tests)
   ✓ Smoke: Claude via cmd bridge
     ✓ verwendet cmd.exe Brücke wenn WSL erkannt wird
     ✓ übergibt Prompt korrekt via stdin an cmd.exe Brücke
     ✓ verwendet direkten Claude-Aufruf ohne WSL
     ✓ cmd.exe Brücke überträgt Exit-Code korrekt
```

---

### Schritt 5: CI-Integration prüfen

**Aktion:** Sicherstellen, dass `.github/workflows/ci.yml` den neuen Test einschließt

**Technische Details:**
Die bestehende CI-Konfiguration sollte bereits alle Tests in `tests/` erfassen:

```yaml
# .github/workflows/ci.yml (bestehend)
- run: npm run check  # Enthält bereits npm test
```

Falls `npm test` nur spezifische Pfade abdeckt, erweitern:

```yaml
- run: npm test -- --coverage
```

---

## Technische Details pro Schritt (Zusammenfassung)

| Schritt | Dateien | LOC-Änderung | Komplexität |
|---------|---------|--------------|-------------|
| 1. Verzeichnis erstellen | `tests/smoke/` | 0 | Trivial |
| 2. Export prüfen/anpassen | `src/pipeline.ts` | 0-1 | Niedrig |
| 3. Smoke Test implementieren | `tests/smoke/claude-cmd-bridge.test.ts` | ~80-100 | Mittel |
| 4. Lokale Validierung | - | 0 | Niedrig |
| 5. CI-Integration | `.github/workflows/ci.yml` | 0-2 | Niedrig |

**Gesamt-LOC-Budget-Impact:**
- Source: 0-1 LOC (Pipeline-Export)
- Tests: ~100 LOC (neuer Test-File)
- Bleibt innerhalb der 300 LOC/Datei-Grenze

---

## Abnahmekriterien

### Funktional
- [ ] Smoke Test erkennt WSL-Umgebung korrekt (`platform === "linux" && WSL_DISTRO_NAME`)
- [ ] Smoke Test verifiziert `cmd.exe`-Aufruf mit korrekten Flags (`/d /s /c`)
- [ ] Smoke Test prüft, dass Claude-Kommando in den `cmd.exe`-Argumenten enthalten ist
- [ ] Smoke Test validiert stdin-Weiterleitung des Prompts
- [ ] Smoke Test prüft Exit-Code-Propagation bei Fehlern
- [ ] Smoke Test bestätigt direkten `claude`-Aufruf ohne WSL

### Nicht-funktional
- [ ] Test läuft in < 5 Sekunden (keine echten Subprozesse)
- [ ] Test ist deterministisch (keine Timing-Abhängigkeiten)
- [ ] Test benötigt keine externe Infrastruktur (vollständig gemockt)
- [ ] Test-Code folgt AGENTS.md-Konventionen (keine verbotenen Patterns)

### CI/CD
- [ ] Test wird automatisch in CI ausgeführt
- [ ] Test-Fehlschlag blockiert Merge
- [ ] Coverage-Report schließt neue Testdatei ein

### Dokumentation
- [ ] Test-Beschreibungen sind auf Deutsch (konsistent mit Codebase)
- [ ] Jeder Test hat klaren Arrange/Act/Assert-Aufbau
- [ ] Mock-Setup ist nachvollziehbar dokumentiert

---

## Risiken und Mitigationen

| Risiko | Wahrscheinlichkeit | Impact | Mitigation |
|--------|-------------------|--------|------------|
| `process.platform` nicht mockbar | Niedrig | Hoch | `Object.defineProperty` statt direkter Zuweisung |
| Env-Variablen-Leak zwischen Tests | Mittel | Mittel | `afterEach`-Cleanup mit Original-Snapshot |
| Pipeline-Struktur ändert sich | Mittel | Mittel | Test mockt auf Subprocess-Ebene, nicht auf Pipeline-Internals |
| CI führt Tests nicht aus | Niedrig | Hoch | Expliziter `tests/` Glob in CI-Config |

---

## Offene Fragen

1. **Soll `shouldUseWindowsClaudeCli` exportiert werden?**
   - Pro: Direkt testbar, klare API
   - Contra: Erhöht öffentliche API-Oberfläche
   - **Empfehlung:** Export nur wenn aktuell nicht möglich, den Test auf Subprocess-Ebene zu schreiben

2. **Soll der Smoke Test in `tests/smoke/` oder `tests/integration/` liegen?**
   - **Empfehlung:** `tests/smoke/` für schnelle, isolierte Validierung der kritischen Pfade

3. **Soll ein npm-Script `test:smoke` hinzugefügt werden?**
   - **Empfehlung:** Nur wenn Smoke Tests separat von Unit-Tests ausgeführt werden sollen
