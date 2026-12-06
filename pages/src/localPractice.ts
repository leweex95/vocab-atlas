import type { LanguagePack, PackEntry } from "./types";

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

export function detectedWords(transcript: string, entries: PackEntry[], locale: string): PackEntry[] {
  const normalize = (text: string): string => text.normalize("NFC").toLocaleLowerCase(locale);
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(locale, { granularity: "word" }) : undefined;
  const tokens = (text: string): string[] => {
    const value = normalize(text);
    if (segmenter) {
      return [...segmenter.segment(value)]
        .filter((segment) => segment.isWordLike).map((segment) => segment.segment);
    }
    return value.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  };
  const transcriptTokens = tokens(transcript);
  const transcriptText = ` ${transcriptTokens.join(" ")} `;
  return entries.filter((entry) => [entry.lemma, ...entry.forms].some((form) => {
    const words = tokens(form);
    return words.length > 0 && transcriptText.includes(` ${words.join(" ")} `);
  }));
}

export function renderLocalPractice(container: HTMLElement, pack: LanguagePack): void {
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
  record.textContent = "Start speaking";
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
  container.append(notice, start, prompt, speakPrompt, answerLabel, consent, record, next, status, results);

  const browser = window as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  let recognition: BrowserRecognition | undefined;
  let active = false;
  let questionIndex = 0;
  const templates = pack.manifest.assessment_prompt_templates;
  const updateControls = (): void => {
    start.disabled = active;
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
    results.replaceChildren();
    start.textContent = "Next question";
    updateControls();
  };
  consentInput.onchange = () => {
    if (!consentInput.checked && active) recognition?.abort();
    updateControls();
  };
  answer.oninput = updateControls;
  speakPrompt.onclick = () => {
    if (!prompt.textContent || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(prompt.textContent);
    utterance.lang = pack.manifest.default_locale;
    window.speechSynthesis.speak(utterance);
  };
  record.onclick = () => {
    if (active) {
      recognition?.stop();
      return;
    }
    if (!Recognition || !consentInput.checked) return;
    recognition = new Recognition();
    recognition.lang = pack.manifest.default_locale;
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        answer.value += `${answer.value ? " " : ""}${event.results[index][0].transcript.trim()}`;
      }
      updateControls();
    };
    recognition.onerror = (event) => { status.textContent = `Speech recognition failed: ${event.error}. You can type your answer.`; };
    recognition.onend = () => {
      active = false;
      record.textContent = "Start speaking";
      if (status.textContent === "Listening...") status.textContent = "Recording stopped. Review your answer.";
      updateControls();
    };
    try {
      recognition.start();
      active = true;
      record.textContent = "Stop speaking";
      status.textContent = "Listening...";
      updateControls();
    } catch {
      status.textContent = "Speech recognition could not start. You can type your answer.";
    }
  };
  next.onclick = () => {
    const matches = detectedWords(answer.value, pack.entries, pack.manifest.default_locale);
    results.replaceChildren();
    const heading = document.createElement("h3");
    heading.textContent = "Detected words (not assessed)";
    const list = document.createElement("p");
    list.textContent = matches.length ? matches.map((entry) => entry.lemma).join(", ") : "No pack words detected.";
    results.append(heading, list);
    status.textContent = "Review the detected words, then choose the next question.";
  };
  container.addEventListener("panelclose", () => {
    recognition?.abort();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, { once: true });
}