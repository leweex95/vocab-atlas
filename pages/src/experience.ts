import type { ProgressStatus } from "./types";

export type Theme = "dark" | "light" | "system";
export type RecentKind = "detected" | "assessed" | "mastered";
export interface PracticeUpdate {
  detected: string[];
  assessed?: string[];
}
export const THEME_KEY = "vocab-atlas:theme";
export function themePreference(value: string | null): Theme {
  return value === "light" || value === "system" ? value : "dark";
}
export function darkTheme(theme: Theme, systemDark: boolean): boolean {
  return theme === "dark" || (theme === "system" && systemDark);
}
export function recentWords(update: PracticeUpdate, before: ReadonlyMap<string, ProgressStatus>, after: ReadonlyMap<string, ProgressStatus>, aliases: Record<string, string> = {}): Map<string, RecentKind> {
  const result = new Map<string, RecentKind>();
  for (const id of update.detected) result.set(aliases[id] ?? id, "detected");
  for (const raw of update.assessed ?? []) {
    const id = aliases[raw] ?? raw;
    result.set(id, before.get(id) !== "mastered" && after.get(id) === "mastered" ? "mastered" : "assessed");
  }
  return result;
}

export function practiceShortcut(event: Pick<KeyboardEvent, "key" | "code" | "repeat" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "isComposing" | "defaultPrevented">, editable: boolean, recordReady: boolean, nextReady: boolean): "record" | "next" | undefined {
  if (editable || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.defaultPrevented) return;
  if ((event.code === "Space" || event.key === " ") && recordReady) return "record";
  if (event.key === "Enter" && nextReady) return "next";
}
export function installPracticeShortcuts(container: HTMLElement, record: HTMLButtonElement, next: HTMLButtonElement): void {
  const keydown = (event: KeyboardEvent) => {
    if (!container.classList.contains("open")) return;
    const target = event.target instanceof Element ? event.target : null;
    const editable = Boolean(target?.closest('input,textarea,select,a,[contenteditable="true"],[role="textbox"]') ||
      (target?.closest("button") && target !== record && target !== next));
    const action = practiceShortcut(event, editable, !record.disabled && !record.closest("[hidden]"), !next.disabled && !next.hidden);
    if (!action) return;
    event.preventDefault();
    (action === "record" ? record : next).click();
  };
  document.addEventListener("keydown", keydown);
  container.addEventListener("panelclose", () => document.removeEventListener("keydown", keydown), { once: true });
}

export function nextQuestionButton(): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "next-question panel-action";
  button.textContent = "Next question · Enter";
  button.hidden = true;
  button.disabled = true;
  return button;
}
export function showNext(button: HTMLButtonElement, ready: boolean): void {
  button.hidden = !ready;
  button.disabled = !ready;
  if (ready) button.focus({ preventScroll: true });
}
