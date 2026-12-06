import type { AssessmentResult, AtlasApi, PracticeSession } from "./api";
import type { LanguagePack } from "./types";
import { detectedWords, prepareWordDetection, renderLocalPractice, type BrowserRecognition, type RecognitionConstructor } from "./localPractice";

import { installPracticeShortcuts, nextQuestionButton, showNext, type PracticeUpdate } from "./experience";
import { speakText } from "./speech";

export function canSubmitTranscript(transcript: string, session: PracticeSession | undefined, consent: boolean): boolean {
  return Boolean(session && consent && transcript.trim());
}

export function renderPractice(container: HTMLElement, api: AtlasApi, languageId: string, locale: string, onComplete: (update: PracticeUpdate) => Promise<void>, pack?: LanguagePack, onDetected: (update: PracticeUpdate) => void = () => {}): void {
  if (!api.configured) {
    if (pack) {
      renderLocalPractice(container, pack, onDetected);
      return;
    }
    const message = document.createElement("p");
    message.className = "panel-feedback";
    message.textContent = "Private API is not configured.";
    container.append(message);
    return;
  }

  let session: PracticeSession | undefined;
  let recording: MediaRecorder | undefined;
  let mediaStream: MediaStream | undefined;
  let chunks: BlobPart[] = [];
  let audioUrl: string | undefined;
  let originalTranscript = "";
  let speechProof: string | null = null;
  let idempotencyKey: string | undefined;
  let recordStartedAt = 0;
  let discardRecording = false;
  let recordTimer = 0;
  let browserRecognition: BrowserRecognition | undefined;
  let browserActive = false;
  let transcribing = false;
  let busy = false;
  let completed = false;
  let closed = false;
  let browserDiscarded = false;
  if (pack) prepareWordDetection(pack.entries, locale);
  const detected = () => pack ? detectedWords(transcript.value, pack.entries, locale).map(entry => entry.id) : [];
  const browser = window as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;

  const status = document.createElement("p");
  status.className = "panel-feedback";
  const start = document.createElement("button");
  start.className = "reset-button panel-action";
  start.type = "button";
  start.textContent = "Start a session";
  const questionConsent = document.createElement("label");
  questionConsent.className = "consent-control";
  const questionConsentInput = document.createElement("input");
  questionConsentInput.type = "checkbox";
  questionConsent.append(questionConsentInput, document.createTextNode("Use an external AI provider to generate questions."));
  const prompt = document.createElement("p");
  prompt.className = "practice-prompt";
  const speakPrompt = document.createElement("button");
  speakPrompt.type = "button";
  speakPrompt.className = "voice-button";
  speakPrompt.textContent = "Read question aloud";
  speakPrompt.disabled = true;
  const modeGroup = document.createElement("fieldset");
  modeGroup.className = "mode-control";
  const modeLegend = document.createElement("legend");
  modeLegend.textContent = "Response type";
  modeGroup.append(modeLegend);
  const modeRadio = (value: "text" | "speech" | "browser_speech", label: string, checked: boolean): HTMLLabelElement => {
    const wrapper = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "response-mode";
    input.value = value;
    input.checked = checked;
    wrapper.append(input, document.createTextNode(label));
    return wrapper;
  };
  modeGroup.append(modeRadio("text", "Text", true), modeRadio("browser_speech", "Browser speech (assessed as text)", false), modeRadio("speech", "Provider transcription", false));

  const consent = document.createElement("label");
  consent.className = "consent-control";
  const consentInput = document.createElement("input");
  consentInput.type = "checkbox";
  consent.append(consentInput, document.createTextNode("Send my confirmed transcript and relevant entries for assessment."));
  const audioConsent = document.createElement("label");
  audioConsent.className = "consent-control";
  const audioConsentInput = document.createElement("input");
  audioConsentInput.type = "checkbox";
  const audioConsentText = document.createTextNode("Send recorded audio to the transcription provider.");
  audioConsent.append(audioConsentInput, audioConsentText);

  const transcriptLabel = document.createElement("label");
  transcriptLabel.className = "transcript-label";
  transcriptLabel.textContent = "Confirmed transcript";
  const transcript = document.createElement("textarea");
  transcript.rows = 6;
  transcript.maxLength = 12_000;
  transcript.placeholder = "Write a response or confirm the transcript here.";
  transcriptLabel.append(transcript);

  const recordActions = document.createElement("div");
  recordActions.className = "record-actions";
  const record = document.createElement("button");
  record.type = "button";
  record.className = "voice-button";
  record.textContent = "Record · Space";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "voice-button";
  cancel.textContent = "Cancel";
  cancel.disabled = true;
  const replay = document.createElement("audio");
  replay.controls = true;
  replay.hidden = true;
  recordActions.append(record, cancel, replay);

  const submit = document.createElement("button");
  submit.type = "button";
  submit.className = "reset-button panel-action";
  submit.textContent = "Confirm transcript and assess";
  submit.disabled = true;
  const results = document.createElement("div");
  results.className = "practice-results";

  const next = nextQuestionButton();
  container.append(questionConsent, start, prompt, speakPrompt, modeGroup, status, consent, audioConsent, transcriptLabel, recordActions, submit, results, next);
  installPracticeShortcuts(container, record, next);
  audioConsent.hidden = true;
  recordActions.hidden = true;
  transcript.disabled = true;
  submit.disabled = true;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    record.disabled = true;
    status.textContent = "Microphone recording is unavailable; text input remains available.";
  }

  const selectedMode = (): "speech" | "text" | "browser_speech" => {
    const value = modeGroup.querySelector<HTMLInputElement>("input:checked")?.value;
    return value === "speech" || value === "browser_speech" ? value : "text";
  };
  const updateSubmit = (): void => {
    const mode = selectedMode();
    const recordingActive = browserActive || recording?.state === "recording";
    submit.disabled = closed || busy || completed || !canSubmitTranscript(transcript.value, session, consentInput.checked) || (mode === "speech" && !originalTranscript) || Boolean(recordingActive) || transcribing;
    speakPrompt.disabled = closed || busy || !session || !("speechSynthesis" in window) || Boolean(recordingActive);
    record.disabled = closed || busy || completed || !session || transcribing || (mode === "browser_speech" ? !Recognition : !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined");
    start.disabled = busy || Boolean(recordingActive) || transcribing;
    modeGroup.disabled = busy || completed || Boolean(recordingActive) || transcribing;
    transcript.readOnly = busy || completed;
  };

  start.onclick = async () => {
    if (busy || closed) return;
    busy = true;
    updateSubmit();
    status.textContent = "Preparing a private session...";
    try {
      const created = await api.createSession(languageId, undefined, questionConsentInput.checked);
      if (closed) return;
      session = created;
      completed = false;
      start.hidden = true;
      showNext(next, false);
      onDetected({ detected: [] });
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      audioUrl = undefined;
      replay.removeAttribute("src");
      replay.hidden = true;
      idempotencyKey = undefined;
      speechProof = null;
      originalTranscript = "";
      prompt.textContent = session.prompt;
      transcript.disabled = false;
      transcript.value = "";
      originalTranscript = "";
      results.replaceChildren();
      recordActions.hidden = selectedMode() === "text";
      audioConsent.hidden = selectedMode() === "text";
      status.textContent = questionConsentInput.checked && session.question_source !== "ai" ? "AI question unavailable; using a prepared question." : "Session ready.";
      updateSubmit();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not start a session.";
      if (completed) showNext(next, true);
    } finally {
      busy = false;
      updateSubmit();
    }
  };
  next.onclick = () => { if (!next.disabled) { showNext(next, false); start.click(); } };

  modeGroup.addEventListener("change", () => {
    if (browserActive) { browserDiscarded = true; browserRecognition?.abort(); }
    if (recording?.state === "recording") { discardRecording = true; transcribing = true; recording.stop(); }
    const mode = selectedMode();
    recordActions.hidden = mode === "text";
    audioConsent.hidden = mode === "text";
    audioConsentInput.checked = false;
    audioConsentText.textContent = mode === "browser_speech"
      ? "Allow the browser's speech service to process audio; it may send audio over the network."
      : "Send recorded audio to the transcription provider.";
    if (mode !== "speech") {
      originalTranscript = "";
      speechProof = null;
    }
    updateSubmit();
  });
  transcript.addEventListener("input", updateSubmit);
  consentInput.addEventListener("change", updateSubmit);
  speakPrompt.onclick = () => {
    if (!session || !("speechSynthesis" in window)) return;
    if (!speakText(session.prompt, locale)) status.textContent = "No matching voice is available; check Settings.";
  };
  audioConsentInput.addEventListener("change", () => {
    if (audioConsentInput.checked) return;
    if (browserActive) { browserDiscarded = true; browserRecognition?.abort(); }
    if (recording?.state === "recording") { discardRecording = true; transcribing = true; recording.stop(); }
    updateSubmit();
  });

  record.onclick = async () => {
    if (closed || busy || completed) return;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    if (selectedMode() === "browser_speech") {
      if (browserActive) { browserRecognition?.stop(); return; }
      if (!audioConsentInput.checked || !Recognition) { status.textContent = "Confirm browser speech processing consent before speaking."; return; }
      browserDiscarded = false;
      browserRecognition = new Recognition();
      browserRecognition.lang = locale;
      browserRecognition.continuous = true;
      browserRecognition.interimResults = false;
      browserRecognition.onresult = (event) => {
        if (closed || browserDiscarded) return;
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          transcript.value += `${transcript.value ? " " : ""}${event.results[index][0].transcript.trim()}`;
        }
        updateSubmit();
      };
      browserRecognition.onerror = (event) => { browserDiscarded = true; status.textContent = `Browser speech failed: ${event.error}. You can type instead.`; };
      browserRecognition.onend = () => {
        browserActive = false;
        record.textContent = "Record · Space";
        cancel.disabled = true;
        if (closed) return;
        if (!browserDiscarded) onDetected({ detected: detected() });
        if (status.textContent === "Listening...") status.textContent = "Words highlighted. Confirm the transcript for assessment.";
        updateSubmit();
      };
      try {
        browserRecognition.start();
        browserActive = true;
        record.textContent = "Stop recording · Space";
        cancel.disabled = false;
        status.textContent = "Listening...";
        updateSubmit();
      } catch { status.textContent = "Browser speech could not start. You can type instead."; }
      return;
    }
    if (recording?.state === "recording") {
      recording.stop();
      record.disabled = true;
      transcribing = true;
      status.textContent = "Preparing your transcript...";
      return;
    }
    if (!audioConsentInput.checked) {
      status.textContent = "Confirm audio processing consent before recording.";
      return;
    }
    try {
      transcribing = true;
      updateSubmit();
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (closed || !audioConsentInput.checked) { mediaStream.getTracks().forEach(track => track.stop()); transcribing = false; updateSubmit(); return; }
      transcribing = false;
      chunks = [];
      discardRecording = false;
      recording = new MediaRecorder(mediaStream);
      recordStartedAt = Date.now();
      recording.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recording.onstop = async () => {
        window.clearTimeout(recordTimer);
        mediaStream?.getTracks().forEach((track) => track.stop());
        mediaStream = undefined;
        record.disabled = false;
        record.textContent = "Record · Space";
        cancel.disabled = true;
        if (discardRecording || closed) {
          chunks = [];
          transcribing = false;
          status.textContent = "Recording discarded.";
          updateSubmit();
          return;
        }
        transcribing = true;
        updateSubmit();
        const audio = new Blob(chunks, { type: recording?.mimeType || "audio/webm" });
        chunks = [];
        const duration = Date.now() - recordStartedAt;
        if (duration < 30_000) {
          transcribing = false;
          status.textContent = "Recording must be at least 30 seconds; audio was not uploaded.";
          updateSubmit();
          return;
        }
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        audioUrl = URL.createObjectURL(audio);
        replay.src = audioUrl;
        replay.hidden = false;
        try {
          const result = await api.transcribe(languageId, session!.session_id, audio, locale);
          if (closed) return;
          originalTranscript = result.transcript;
          speechProof = result.speech_proof;
          transcript.value = result.transcript;
          onDetected({ detected: detected() });
          status.textContent = "Review and edit the transcript before assessment.";
          updateSubmit();
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : "Transcription failed; switch to text input to continue.";
        } finally { transcribing = false; updateSubmit(); }
      };
      recording.start();
      record.textContent = "Stop recording · Space";
      cancel.disabled = false;
      status.textContent = "Recording. Maximum length: 120 seconds.";
      updateSubmit();
      recordTimer = window.setTimeout(() => { if (recording?.state === "recording") recording.stop(); }, 120_000);
    } catch (error) {
      transcribing = false;
      mediaStream?.getTracks().forEach(track => track.stop());
      updateSubmit();
      status.textContent = error instanceof Error ? error.message : "Microphone access is unavailable.";
    }
  };

  cancel.onclick = () => {
    if (browserActive) { browserDiscarded = true; browserRecognition?.abort(); }
    if (recording?.state === "recording") {
      discardRecording = true;
      transcribing = true;
      recording.stop();
      record.textContent = "Record · Space";
    }
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = undefined;
    replay.removeAttribute("src");
    replay.hidden = true;
  };

  submit.onclick = async () => {
    if (submit.disabled || closed || busy || completed || !session || !canSubmitTranscript(transcript.value, session, consentInput.checked)) return;
    busy = true;
    updateSubmit();
    const matched = detected();
    onDetected({ detected: matched });
    status.textContent = "Assessing confirmed transcript...";
    idempotencyKey ??= crypto.randomUUID();
    try {
      const modality: "speech" | "text" = selectedMode() === "speech" ? "speech" : "text";
      const body = {
        transcript: transcript.value,
        ...(modality === "speech" && speechProof ? { speech_proof: speechProof } : {}),
        modality,
        confirmed: true as const,
      };
      const result = await api.assess(languageId, session.session_id, body, idempotencyKey);
      if (closed) return;
      completed = true;
      displayResults(results, result);
      await onComplete({ detected: matched, assessed: result.observations.filter(o => o.outcome === "correct").map(o => o.entry_id) });
      if (closed) return;
      status.textContent = "Assessment complete. Map updated.";
      showNext(next, true);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Assessment failed.";
    } finally {
      busy = false;
      updateSubmit();
    }
  };

  container.addEventListener("panelclose", () => {
    closed = true;
    discardRecording = true;
    browserDiscarded = true;
    browserRecognition?.abort();
    if (recording?.state === "recording") recording.stop();
    mediaStream?.getTracks().forEach((track) => track.stop());
    window.clearTimeout(recordTimer);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, { once: true });
}

function displayResults(container: HTMLElement, result: AssessmentResult): void {
  container.replaceChildren();
  const heading = document.createElement("h3");
  heading.textContent = "Observed vocabulary";
  container.append(heading);
  if (!result.observations.length) {
    const empty = document.createElement("p");
    empty.textContent = "No confirmed observations; no progress was changed.";
    container.append(empty);
    return;
  }
  for (const observation of result.observations) {
    const item = document.createElement("p");
    item.textContent = `${observation.lemma ?? observation.entry_id}: ${observation.outcome.replaceAll("_", " ")} (${observation.kind.replaceAll("_", " ")})`;
    container.append(item);
  }
}
