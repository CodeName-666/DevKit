export type PlanPromptInput = {
  task: string;
  planPath: string;
};

export type ImplPromptInput = {
  planPath: string;
};

export function buildPlanPrompt(input: PlanPromptInput): string {
  return [
    "Erstelle einen detaillierten Entwicklungsplan fuer folgende Aufgabe:",
    "",
    "<aufgabe>",
    input.task,
    "</aufgabe>",
    "",
    `Schreibe den Plan als Markdown-Datei nach: ${input.planPath}`,
    "",
    "Der Plan soll enthalten:",
    "- Ziel und Kontext",
    "- Betroffene Dateien (lesen, aendern, erstellen)",
    "- Schritt-fuer-Schritt Implementierung",
    "- Technische Details pro Schritt",
    "- Abnahmekriterien"
  ].join("\n");
}

export function buildImplPrompt(input: ImplPromptInput): string {
  return [
    `Lies den Entwicklungsplan in ${input.planPath} und setze ihn vollstaendig um.`,
    "Halte dich exakt an die Schritte im Plan."
  ].join("\n");
}
