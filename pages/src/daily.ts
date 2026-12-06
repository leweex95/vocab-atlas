import type { AtlasApi, DailyCardResponse } from "./api";
import type { LanguagePack, PackEntry } from "./types";

export function voiceForLocale<T extends { lang: string }>(locale: string, voices: T[]): T | undefined {
  const expected = locale.toLocaleLowerCase();
  return voices.find((voice) => voice.lang.toLocaleLowerCase() === expected);
}

export function appendWordMetadata(container: HTMLElement, entry: PackEntry): void {
  const metadata = document.createElement("p");
  metadata.className = "detail-meta";
  metadata.title = "Wordfreq Zipf frequency is a logarithmic corpus frequency estimate, not a CEFR level.";
  const details = [
    entry.frequency_zipf != null ? `Frequency: ${entry.frequency_zipf.toFixed(2)} Zipf` : "Frequency: unavailable",
    entry.frequency_rank != null ? `Rank: ${entry.frequency_rank.toLocaleString()}` : "Rank: unavailable",
    entry.cefr_level ? `CEFR: ${entry.cefr_level}${entry.cefr_basis === "estimated" ? " (estimate)" : ""}${entry.cefr_source ? ` (${entry.cefr_source})` : ""}` : "CEFR: unclassified",
    ...(entry.stress_form ? [`Stress: ${entry.stress_form}`] : []),
  ];
  metadata.textContent = details.join(" · ");
  container.append(metadata);
}

export function appendSenseTranslations(container: HTMLElement, translations: Record<string, string[]> | undefined, sources?: Record<string, string>): void {
  for (const [language, words] of Object.entries(translations ?? {})) {
    if (!words.length) continue;
    const text = document.createElement("p");
    text.className = "detail-meta";
    text.textContent = `${language}${sources?.[language] ? ` (${sources[language]})` : ""}: ${words.join(", ")}`;
    container.append(text);
  }
}

export function appendAiTranslation(container: HTMLElement, entry: PackEntry, languageId: string, api: AtlasApi): void {
  const section = document.createElement("section");
  const label = document.createElement("label");
  label.className = "transcript-label";
  label.textContent = "Translation language";
  const target = document.createElement("input");
  target.value = "hu";
  target.maxLength = 35;
  target.setAttribute("aria-label", "Translation language code");
  label.append(target);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "voice-button";
  button.textContent = "Translate with AI";
  button.disabled = !api.configured;
  if (!api.configured) button.title = "Configure the private API and a provider to translate.";
  const results = document.createElement("div");
  results.className = "practice-results";
  section.append(label, button, results);
  container.append(section);
  button.onclick = async () => {
    const language = target.value.trim();
    if (!language) return;
    if (!window.confirm("Send this word and its definitions to the configured AI provider? This may incur a charge.")) return;
    button.disabled = true;
    results.textContent = "Translating...";
    try {
      const response = await api.translate(languageId, entry.id, language);
      results.replaceChildren();
      const notice = document.createElement("p");
      notice.className = "panel-feedback";
      notice.textContent = `AI-generated ${response.target_language} translations; verify before relying on them.`;
      results.append(notice);
      for (const item of response.translations) {
        const sense = entry.senses.find((value) => value.id === item.sense_id);
        if (!sense) continue;
        const text = document.createElement("p");
        text.textContent = `${sense.definition}: ${item.translations.join(", ")}`;
        results.append(text);
      }
      if (!response.translations.length) results.append(document.createTextNode("No translation was available."));
    } catch (error) {
      results.textContent = error instanceof Error ? error.message : "Translation is unavailable.";
    } finally { button.disabled = !api.configured; }
  };
}

export function appendPronunciations(container: HTMLElement, entry: PackEntry, pack: LanguagePack): void {
  const section = document.createElement("section");
  const title = document.createElement("p");
  title.className = "part-of-speech";
  title.textContent = "Pronunciation";
  section.append(title);
  const buttons = pack.manifest.pronunciation_variants.map((variant) => {
    const button = document.createElement("button");
    button.className = "voice-button";
    button.type = "button";
    button.textContent = `Play ${variant.label}`;
    button.onclick = () => {
      const voice = voiceForLocale(variant.locale, speechSynthesis.getVoices());
      if (!voice) return;
      const utterance = new SpeechSynthesisUtterance(entry.lemma);
      utterance.lang = variant.locale;
      utterance.voice = voice;
      speechSynthesis.cancel();
      speechSynthesis.speak(utterance);
    };
    section.append(button);
    return { button, variant };
  });
  const refresh = (): void => {
    const voices = "speechSynthesis" in window ? speechSynthesis.getVoices() : [];
    for (const { button, variant } of buttons) {
      const voice = voiceForLocale(variant.locale, voices);
      button.disabled = !voice;
      button.title = voice ? `Play ${variant.label} pronunciation` : `No ${variant.label} voice is available in this browser.`;
    }
  };
  refresh();
  if ("speechSynthesis" in window) {
    speechSynthesis.addEventListener("voiceschanged", refresh);
    container.addEventListener("panelclose", () => speechSynthesis.removeEventListener("voiceschanged", refresh), { once: true });
  }
  if (!buttons.length) {
    const unavailable = document.createElement("p");
    unavailable.className = "detail-meta";
    unavailable.textContent = "No pronunciation variant is available.";
    section.append(unavailable);
  }
  container.append(section);
}

export function renderDailyCard(
  container: HTMLElement,
  card: DailyCardResponse,
  pack: LanguagePack,
  onAcknowledge: () => Promise<void>,
): void {
  const heading = document.createElement("h2");
  heading.textContent = card.entry.lemma;
  container.append(heading);
  const meta = document.createElement("p");
  meta.className = "detail-meta";
  const cluster = pack.clusters.find((item) => item.id === card.entry.cluster_id)?.label ?? card.entry.cluster_id;
  meta.textContent = `${card.local_date} · ${cluster}`;
  container.append(meta);
  appendWordMetadata(container, card.entry);

  const mode = document.createElement("p");
  mode.className = "part-of-speech";
  mode.textContent = card.effective_mode.replaceAll("_", " ");
  container.append(mode);
  if (card.fallback_reason) {
    const reason = document.createElement("p");
    reason.className = "panel-feedback";
    reason.textContent = card.fallback_reason;
    container.append(reason);
  }

  for (const sense of card.entry.senses) {
    const section = document.createElement("section");
    const pos = document.createElement("p");
    pos.className = "part-of-speech";
    pos.textContent = sense.pos;
    const definition = document.createElement("p");
    definition.textContent = sense.definition;
    section.append(pos, definition);
    appendSenseTranslations(section, sense.translations, sense.translation_sources);
    for (const example of sense.examples) {
      const sample = document.createElement("blockquote");
      sample.textContent = example;
      section.append(sample);
    }
    if (!sense.examples.length) {
      const noExample = document.createElement("p");
      noExample.className = "detail-meta";
      noExample.textContent = "No example is available for this sense.";
      section.append(noExample);
    }
    container.append(section);
  }

  appendPronunciations(container, card.entry, pack);

  const neighbors = pack.neighbors?.[card.entry.id] ?? [];
  const entries = new Map(pack.entries.map((entry) => [entry.id, entry]));
  const neighborNames = neighbors.slice(0, 5).map((id) => entries.get(id)?.lemma).filter((lemma): lemma is string => Boolean(lemma));
  const related = document.createElement("p");
  related.className = "detail-meta";
  related.textContent = neighborNames.length ? `Related: ${neighborNames.join(", ")}` : "No related words are available.";
  container.append(related);

  const viewed = document.createElement("p");
  viewed.className = "panel-feedback";
  const acknowledge = document.createElement("button");
  acknowledge.className = "reset-button panel-action";
  acknowledge.type = "button";
  acknowledge.textContent = card.viewed_at ? "Viewed today" : "Mark as viewed";
  acknowledge.disabled = Boolean(card.viewed_at);
  acknowledge.onclick = async () => {
    acknowledge.disabled = true;
    try {
      await onAcknowledge();
      acknowledge.textContent = "Viewed today";
      viewed.textContent = "Exposure recorded.";
    } catch (error) {
      acknowledge.disabled = false;
      viewed.textContent = error instanceof Error ? error.message : "Could not record this view.";
    }
  };
  container.append(acknowledge, viewed);
}
