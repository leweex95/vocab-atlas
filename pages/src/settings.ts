import type { UserSettings } from "./api";

export const SAMPLING_MODES: Array<{ value: UserSettings["sampling_mode"]; label: string }> = [
  { value: "random", label: "Random" },
  { value: "familiar_cluster", label: "Familiar topics" },
  { value: "semantic_neighbor", label: "Semantic neighbors" },
  { value: "weak_cluster", label: "Topics to strengthen" },
  { value: "review", label: "Due for review" },
];

export function appendSettingsForm(
  container: HTMLElement,
  settings: UserSettings,
  disabled: boolean,
  onSave: (value: Pick<UserSettings, "sampling_mode" | "timezone"> & Partial<Pick<UserSettings, "llm_provider">>) => Promise<void>,
  modes = SAMPLING_MODES,
): void {
  const form = document.createElement("form");
  form.className = "settings-form";
  const modeLabel = document.createElement("label");
  modeLabel.textContent = "Daily word selection";
  const modeSelect = document.createElement("select");
  modeSelect.name = "sampling_mode";
  for (const mode of modes) modeSelect.add(new Option(mode.label, mode.value));
  modeSelect.value = settings.sampling_mode;
  modeLabel.append(modeSelect);
  const timezoneLabel = document.createElement("label");
  timezoneLabel.textContent = "Time zone";
  const timezone = document.createElement("input");
  timezone.name = "timezone";
  timezone.value = settings.timezone;
  timezone.autocomplete = "off";
  timezoneLabel.append(timezone);
  const providerLabel = document.createElement("label");
  providerLabel.textContent = "AI provider";
  const provider = document.createElement("select");
  provider.name = "llm_provider";
  provider.add(new Option("Server default", ""));
  const labels: Record<string, string> = { vio: "VIO", textgenhub: "TextGenHub ChatGPT", deepseek: "DeepSeek", openai: "OpenAI" };
  for (const mode of settings.available_providers ?? []) provider.add(new Option(labels[mode] ?? mode, mode));
  provider.value = settings.llm_provider ?? "";
  providerLabel.append(provider);
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.textContent = "Save settings";
  submit.disabled = disabled;
  const feedback = document.createElement("p");
  feedback.className = "panel-feedback";
  form.append(modeLabel, timezoneLabel);
  if (settings.available_providers?.length) form.append(providerLabel);
  form.append(submit, feedback);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await onSave({ sampling_mode: modeSelect.value as UserSettings["sampling_mode"], timezone: timezone.value.trim(),
        ...(settings.available_providers?.length ? { llm_provider: (provider.value || null) as UserSettings["llm_provider"] } : {}) });
      feedback.textContent = "Settings saved.";
    } catch (error) {
      feedback.textContent = error instanceof Error ? error.message : "Settings could not be saved.";
    } finally {
      submit.disabled = disabled;
    }
  });
  container.append(form);
}
