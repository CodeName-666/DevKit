# DevKit CLI

DevKit ist eine Zwei-Schritt-CLI fuer Planung (Claude Code) und Umsetzung (Codex CLI).

## Konfiguration

Die statischen Werte liegen in YAML-Dateien unter `config/`:

- `config/defaults.yaml`: Standardwerte fuer Claude/Codex Laufparameter
- `config/messages.yaml`: CLI- und Pipeline-Status/Fehlermeldungen
- `config/paths.yaml`: Run-Verzeichnis, Dateinamen und Timestamp-Format
- `config/prompts/plan.yaml`: Prompt-Template fuer Plan-Erstellung
- `config/prompts/impl.yaml`: Prompt-Template fuer Implementierung

## Template-Syntax

Die YAML-Templates unterstuetzen einfache Platzhalter:

- `{{name}}` fuer Werte
- `{{obj.prop}}` fuer verschachtelte Werte
- `{{#items}} ... {{/items}}` fuer Array-Sektionen
- `{{.}}` fuer das aktuelle Element in einer Sektion

## Entwicklung

- `npm run dev -- run "<aufgabe>"` startet einen Run im Dev-Modus
- `npm run check` fuehrt Tests und Typecheck aus
- `npm run build` erstellt `dist/`
