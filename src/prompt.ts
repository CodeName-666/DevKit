export type PlanPromptInput = {
  task: string;
  planPath: string;
  sections?: string[];
};

export type ImplPromptInput = {
  planPath: string;
};

export const DEFAULT_PLAN_SECTIONS = [
  "Ziel und Kontext",
  "Betroffene Dateien (lesen, aendern, erstellen)",
  "Schritt-fuer-Schritt Implementierung",
  "Technische Details pro Schritt",
  "Abnahmekriterien"
];

export function buildPlanPrompt(input: PlanPromptInput): string {
  const sections = input.sections ?? DEFAULT_PLAN_SECTIONS;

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
    ...sections.map((section) => `- ${section}`)
  ].join("\n");
}

export function buildImplPrompt(input: ImplPromptInput): string {
  return [
    `Lies den Entwicklungsplan in ${input.planPath} und setze ihn vollstaendig um.`,
    "Halte dich exakt an die Schritte im Plan."
  ].join("\n");
}
