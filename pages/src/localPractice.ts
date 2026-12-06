import type { LanguagePack, PackEntry } from "./types";
import { installPracticeShortcuts, nextQuestionButton, showNext, type PracticeUpdate } from "./experience";
import { speakText } from "./speech";

export interface SpeechResultEvent {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

export interface BrowserRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type RecognitionConstructor = new () => BrowserRecognition;

type WordIndex = { tokens: (text: string) => string[]; forms: Map<string, Array<{ words: string[]; entry: PackEntry }>> };
const wordIndexes = new WeakMap<PackEntry[], Map<string, WordIndex>>();

export function prepareWordDetection(entries: PackEntry[], locale: string): WordIndex {
  let languages = wordIndexes.get(entries);
  if (!languages) { languages = new Map(); wordIndexes.set(entries, languages); }
  const cached = languages.get(locale);
  if (cached) return cached;
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(locale, { granularity: "word" }) : undefined;
  const tokens = (text: string): string[] => {
    const value = text.normalize("NFC").toLocaleLowerCase(locale);
    return segmenter ? [...segmenter.segment(value)].filter(segment => segment.isWordLike).map(segment => segment.segment)
      : value.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  };
  const forms: WordIndex["forms"] = new Map();
  for (const entry of entries) {
    for (const form of new Set([entry.lemma, ...entry.forms])) {
      const words = tokens(form);
      if (!words.length) continue;
      const matches = forms.get(words[0]) ?? [];
      matches.push({ words, entry });
      forms.set(words[0], matches);
    }
  }
  const result = { tokens, forms };
  languages.set(locale, result);
  return result;
}

export function detectedWords(transcript: string, entries: PackEntry[], locale: string): PackEntry[] {
  const index = prepareWordDetection(entries, locale);
  const tokens = index.tokens(transcript);
  const matched = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    for (const candidate of index.forms.get(tokens[i]) ?? []) {
      if (candidate.words.every((word, offset) => word === tokens[i + offset])) matched.add(candidate.entry.id);
    }
  }
  return entries.filter(entry => matched.has(entry.id));
}

export function renderLocalPractice(container: HTMLElement, pack: LanguagePack, onUpdate: (update: PracticeUpdate) => void = () => {}): void {
  const notice = document.createElement("p");
  notice.className = "panel-feedback";
  notice.textContent = "Practice without assessment: detected words are not verified and progress is not saved.";
  const start = document.createElement("button");
  start.className = "reset-button panel-action";
  start.textContent = "Start practice";
  const prompt = document.createElement("p");
  prompt.className = "practice-prompt";
  const speakPrompt = document.createElement("button");
  speakPrompt.type = "button";
  speakPrompt.className = "voice-button";
  speakPrompt.textContent = "Read question aloud";
  speakPrompt.disabled = true;
  const answerLabel = document.createElement("label");
  answerLabel.className = "transcript-label";
  answerLabel.textContent = "Your answer";
  const answer = document.createElement("textarea");
  answer.rows = 6;
  answer.maxLength = 12000;
  answer.disabled = true;
  answerLabel.append(answer);
  const consent = document.createElement("label");
  consent.className = "consent-control";
  const consentInput = document.createElement("input");
  consentInput.type = "checkbox";
  consent.append(consentInput, document.createTextNode("Allow my browser's speech service to process audio; it may send audio over the network."));
  const record = document.createElement("button");
  record.type = "button";
  record.className = "voice-button";
  record.textContent = "Start speaking · Space";
  record.disabled = true;
  const next = document.createElement("button");
  next.className = "reset-button panel-action";
  next.textContent = "Review answer";
  next.disabled = true;
  const status = document.createElement("p");
  status.className = "panel-feedback";
  status.setAttribute("role", "status");
  const results = document.createElement("div");
  results.className = "practice-results";
  const advance = nextQuestionButton();
  container.append(notice, start, prompt, speakPrompt, answerLabel, consent, record, next, status, results, advance);
  installPracticeShortcuts(container, record, advance);

  const browser = window as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  let recognition: BrowserRecognition | undefined;
  let active = false;
  let discarded = false;
  let closed = false;
  let reviewed = false;
  let questionIndex = 0;
  const templates = pack.manifest.assessment_prompt_templates;
  prepareWordDetection(pack.entries, pack.manifest.default_locale);
  const updateControls = (): void => {
    start.disabled = active;
    start.hidden = !answer.disabled;
    if (reviewed) { record.disabled = true; next.disabled = true; return; }
    speakPrompt.disabled = !prompt.textContent || !("speechSynthesis" in window) || active;
    record.disabled = !Recognition || !consentInput.checked || answer.disabled;
    next.disabled = answer.disabled || !answer.value.trim() || active;
  };
  if (!Recognition) status.textContent = "Browser speech recognition is unavailable. You can type an answer.";
  start.onclick = () => {
    if (!templates.length) {
      status.textContent = "This pack has no practice questions.";
      return;
    }
    prompt.textContent = templates[questionIndex % templates.length];
    questionIndex += 1;
    answer.value = "";
    answer.disabled = false;
    answer.readOnly = false;
    reviewed = false;
    discarded = false;
    showNext(advance, false);
    results.replaceChildren();
    onUpdate({ detected: [] });
    status.textContent = "Space: start/stop speaking. You can also type an answer.";
    start.textContent = "Next question";
    updateControls();
  };
  advance.onclick = () => start.click();
  consentInput.onchange = () => {
    if (!consentInput.checked && active) { discarded = true; recognition?.abort(); }
    updateControls();
  };
  answer.oninput = updateControls;
  speakPrompt.onclick = () => {
    if (!prompt.textContent || !("speechSynthesis" in window)) return;
    if (!speakText(prompt.textContent, pack.manifest.default_locale)) status.textContent = "No matching voice is available; check Settings.";

  };
  record.onclick = () => {
    if (active) {
      recognition?.stop();
      return;
    }
    if (!Recognition || !consentInput.checked) return;
    discarded = false;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    recognition = new Recognition();
    recognition.lang = pack.manifest.default_locale;
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      if (closed || discarded) return;
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        answer.value += `${answer.value ? " " : ""}${event.results[index][0].transcript.trim()}`;
      }
      updateControls();
    };
    recognition.onerror = (event) => { discarded = true; status.textContent = `Speech recognition failed: ${event.error}. You can type your answer.`; };
    recognition.onend = () => {
      active = false;
      record.textContent = "Start speaking · Space";
      if (closed) return;
      if (!discarded && answer.value.trim()) review();
      else updateControls();
    };
    try {
      recognition.start();
      active = true;
      record.textContent = "Stop speaking · Space";
      status.textContent = "Listening...";
      updateControls();
    } catch {
      status.textContent = "Speech recognition could not start. You can type your answer.";
    }
  };
  function review(): void {
    if (closed || active || reviewed || !answer.value.trim()) return;
    reviewed = true;
    answer.readOnly = true;
    const matches = detectedWords(answer.value, pack.entries, pack.manifest.default_locale);
    results.replaceChildren();
    const heading = document.createElement("h3");
    heading.textContent = "Detected words (not assessed)";
    const list = document.createElement("p");
    list.textContent = matches.length ? matches.map((entry) => entry.lemma).join(", ") : "No pack words detected.";
    results.append(heading, list);
    onUpdate({ detected: matches.map(entry => entry.id) });
    status.textContent = `${matches.length} detected words highlighted on the map. Not independently assessed.`;
    updateControls();
    showNext(advance, true);
  }
  next.onclick = review;
  container.addEventListener("panelclose", () => {
    closed = true;
    discarded = true;
    recognition?.abort();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, { once: true });
}