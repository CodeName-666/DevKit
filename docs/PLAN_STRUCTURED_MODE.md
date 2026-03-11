# Implementierungsplan: Structured Plan Mode (`--structured`)

## Ziel

Der bestehende `plan`-Command erhaelt ein `--structured` Flag, das statt
Freitext-Markdown ein strukturiertes JSON-Refinement erzeugt — mit
Architektur-Budget-Pruefung, Vision-Alignment und konkreten Datei-Tasks.

Kein neuer Command, kein neues Konzept. Gleicher Einstiegspunkt, zwei Detailgrade.

## Nutzung

```bash
# Wie bisher — Freitext-Markdown
devkit plan "Config Validation"

# Neu — strukturiertes JSON mit Architektur-Check
devkit plan "Config Validation" --structured
devkit plan "Config Validation" --structured --context src/config/

# Auch im vollen Run nutzbar
devkit run "Config Validation" --structured
```

## Architektur-Impact

- **Neue Dateien:** 0 (config/prompts/refine.yaml existiert bereits)
- **Geaenderte Dateien:** 4
- **Datei-Budget:** bleibt bei 14/15
- **LOC-Impact:** ca. +30 LOC verteilt auf 4 Dateien

## Aenderungen

### 1. `src/config/types.ts` — Refine-Prompt in AppConfig aufnehmen

**Was:** `refine` als optionalen Prompt-Typ in `AppConfig.prompts` ergaenzen.

```typescript
// Vorher:
prompts: {
  plan: PromptTemplateConfig;
  impl: PromptTemplateConfig;
  review: PromptTemplateConfig;
};

// Nachher:
prompts: {
  plan: PromptTemplateConfig;
  impl: PromptTemplateConfig;
  review: PromptTemplateConfig;
  refine: PromptTemplateConfig;
};
```

**LOC-Delta:** +1

---

### 2. `src/config/loader.ts` — refine.yaml laden

**Was:** In `loadConfig()` das refine-Template laden.

```typescript
// In loadConfig(), nach review-Zeile:
refine: loadYamlFile<PromptTemplateConfig>("prompts/refine.yaml"),
```

**LOC-Delta:** +1

---

### 3. `src/pipelinePhases.ts` — Structured-Prompt bauen + Phase anpassen

**Was:**

a) Neue Funktion `buildStructuredPlanPrompt()` die das refine-Template rendert:

```typescript
export function buildStructuredPlanPrompt(
  task: string,
  filesCurrent: number,
  contextFiles?: ContextFile[]
): string {
  const refineConfig = getConfig().prompts.refine;
  const files = contextFiles ?? [];
  return renderConfigTemplate(refineConfig.template, {
    task,
    filesCurrent,
    hasContext: files.length > 0,
    contextFiles: files
  });
}
```

b) `runPlanPhase` erhaelt `structured?: boolean` in `PlanOptions`.
   Wenn `structured` aktiv:
   - `buildStructuredPlanPrompt()` statt `buildPlanPrompt()` verwenden
   - Dateianzahl automatisch per `glob` auf `src/**/*.ts` ermitteln
   - Output als `refinement.json` speichern (zusaetzlich zu plan.md falls der
     Agent diese auch schreibt)

c) `PlanOptions` erweitern:

```typescript
export type PlanOptions = {
  // ... bestehende Felder ...
  structured?: boolean | undefined;
};
```

**LOC-Delta:** ca. +20

---

### 4. `src/runCli.ts` — `--structured` Flag parsen

**Was:**

a) In `parseRunArgs()`: Flag `--structured` erkennen (analog zu `--review`):

```typescript
if (current === "--structured") { structured = true; continue; }
```

b) In `ParsedRunArgs` Type: `structured?: boolean` ergaenzen.

c) An `runPlanPhase()` und `runPipeline()` durchreichen:

```typescript
// Im plan-Pfad:
...(parsed.structured ? { structured: true } : {})

// Im run-Pfad:
...(parsed.structured ? { structured: true } : {})
```

**LOC-Delta:** ca. +8

---

### 5. `config/prompts/refine.yaml` — Anpassung Template-Variablen

**Was:** `refine.yaml` existiert bereits. Die Variable `{{filesCurrent}}` wird
automatisch zur Laufzeit befuellt (Schritt 3). Keine Aenderung noetig, nur
sicherstellen dass die Template-Variablen mit dem Code uebereinstimmen.

Aktuell im Template verwendet: `{{filesCurrent}}`, `{{task}}`,
`{{#hasContext}}`, `{{#contextFiles}}`, `{{path}}`, `{{content}}`.

**LOC-Delta:** 0

---

## Dateizaehlung fuer `filesCurrent`

Die Dateizahl wird zur Laufzeit ermittelt:

```typescript
import { readdirSync } from "node:fs";
import { resolve } from "node:path";

function countSourceFiles(cwd: string): number {
  const srcDir = resolve(cwd, "src");
  // Zaehlt .ts-Dateien in src/ (nicht rekursiv in Unterordnern noetig,
  // da das Projekt flach ist), exkl. index.ts und tests/
  return readdirSync(srcDir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()
      && entry.name.endsWith(".ts")
      && entry.name !== "index.ts"
      && !entry.parentPath?.includes("tests"))
    .length;
}
```

Diese Hilfsfunktion gehoert in `pipelinePhases.ts` als lokale Funktion,
nicht als Export — sie wird nur dort gebraucht.

---

## Output-Format

Bei `--structured` speichert die Plan-Phase zwei Artefakte:

| Datei | Inhalt |
|-------|--------|
| `.agent/run/<id>/plan.md` | Wird weiterhin vom Agent geschrieben (falls er es tut) |
| `.agent/run/<id>/refinement.json` | Strukturiertes JSON — primaerer Output |

Der Implementer kann beides konsumieren. Das JSON ist maschinenlesbar und
kann spaeter fuer automatische Validierung genutzt werden (z.B. Budget-Check
vor der Implementierung).

---

## Nicht-Ziele

- Kein eigener `refine`-Command (alles laeuft ueber `plan --structured`)
- Kein automatischer Budget-Blocker (nur Warnung im JSON)
- Keine Aenderung am bestehenden `plan`-Verhalten ohne `--structured`
- Keine neuen Dateien im `src/`-Verzeichnis

## Reihenfolge

1. `src/config/types.ts` — Type erweitern
2. `src/config/loader.ts` — Loader erweitern
3. `src/pipelinePhases.ts` — Prompt-Builder + Phase anpassen
4. `src/runCli.ts` — CLI-Flag parsen und durchreichen
5. Test: `devkit plan "Test Feature" --structured --dry-run`
