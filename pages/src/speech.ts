export interface VoiceChoice { lang: string; name?: string; voiceURI?: string; localService?: boolean; default?: boolean }
export function voiceForLocale<T extends VoiceChoice>(locale: string, voices: T[], preferred?: string | null): T | undefined {
  const matches = voices.filter(v => v.lang.replaceAll("_", "-").toLowerCase() === locale.replaceAll("_", "-").toLowerCase());
  const selected = matches.find(v => v.voiceURI && v.voiceURI === preferred);
  if (selected) return selected;
  const score = (v: T) => /natural|neural|premium|enhanced|online/i.test(v.name ?? "") ? 10 : v.default ? 1 : 0;
  return [...matches].sort((a, b) => score(b) - score(a))[0];
}
function preference(locale: string): string | null {
  try { return localStorage.getItem("vocab-atlas:voice:" + locale); } catch { return null; }
}
export function speechRate(value: string | null): number {
  const rate = value === null ? 0.95 : Number(value);
  return Number.isFinite(rate) && rate >= 0.75 && rate <= 1.15 ? rate : 0.95;
}
export function speakText(text: string, locale: string): boolean {
  if (!("speechSynthesis" in window)) return false;
  const voice = voiceForLocale(locale, speechSynthesis.getVoices(), preference(locale));
  if (!voice) return false;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = locale;
  utterance.voice = voice;
  try { utterance.rate = speechRate(localStorage.getItem("vocab-atlas:speech-rate")); } catch { utterance.rate = 0.95; }
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
  return true;
}
export function appendVoiceSettings(container: HTMLElement, locales: string[]): void {
  const section = document.createElement("section");
  section.className = "settings-form";
  const title = document.createElement("h3");
  title.textContent = "Speech voice";
  section.append(title);
  const note = document.createElement("p");
  note.textContent = "Natural / neural voices are preferred when your browser offers them. Online system voices may process text remotely. No paid TTS service is configured.";
  section.append(note);
  if (!("speechSynthesis" in window)) { container.append(section); return; }
  const refreshers: Array<() => void> = [];
  for (const locale of new Set(locales)) {
    const label = document.createElement("label");
    label.textContent = locale;
    const select = document.createElement("select");
    const refresh = () => {
      select.replaceChildren(new Option("Automatic (best available)", ""));
      const voices = speechSynthesis.getVoices().filter(v => v.lang.replaceAll("_", "-").toLowerCase() === locale.toLowerCase());
      for (const voice of voices) select.add(new Option(voice.name, voice.voiceURI));
      select.value = preference(locale) ?? "";
      if (select.selectedIndex < 0) select.value = "";
    };
    refreshers.push(refresh);
    select.onchange = () => { try { localStorage.setItem("vocab-atlas:voice:" + locale, select.value); } catch { /* unavailable */ } };
    label.append(select);
    section.append(label);
  }
  const rateLabel = document.createElement("label");
  rateLabel.textContent = "Speech speed";
  const rate = document.createElement("select");
  for (const value of [0.75, 0.85, 0.95, 1, 1.15]) rate.add(new Option(value + "×", String(value)));
  try { rate.value = String(speechRate(localStorage.getItem("vocab-atlas:speech-rate"))); } catch { rate.value = "0.95"; }
  rate.onchange = () => { try { localStorage.setItem("vocab-atlas:speech-rate", rate.value); } catch { /* unavailable */ } };
  rateLabel.append(rate);
  section.append(rateLabel);
  const preview = document.createElement("button");
  preview.type = "button";
  preview.textContent = "Preview voice";
  preview.onclick = () => {
    const locale = locales[0];
    note.textContent = speakText(locale.startsWith("ru") ? "Сегодня хороший день для изучения новых слов." : "Today is a good day to learn new words.", locale) ? "Playing selected voice." : "No matching voice is installed in this browser.";
  };
  section.append(preview);
  const refresh = () => refreshers.forEach(fn => fn());
  refresh();
  speechSynthesis.addEventListener("voiceschanged", refresh);
  container.addEventListener("panelclose", () => { speechSynthesis.removeEventListener("voiceschanged", refresh); speechSynthesis.cancel(); }, { once: true });
  container.append(section);
}
