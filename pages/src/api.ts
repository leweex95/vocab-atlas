import type { ProgressStatus } from "./types";

export interface ProgressRecord {
  entry_id: string;
  status: ProgressStatus;
  exposure_count: number;
  correct_active_count: number;
  correct_passive_count: number;
  incorrect_count: number;
  last_seen_at: string | null;
  last_tested_at: string | null;
  next_review_at: string | null;
}

export interface ProgressResponse {
  progress: ProgressRecord[];
  counts: { mastered: number; assessed: number; pack_size: number };
}

export interface UserSettings {
  sampling_mode: "random" | "familiar_cluster" | "semantic_neighbor" | "weak_cluster" | "review";
  timezone: string;
  updated_at: string | null;
  llm_provider?: "vio" | "textgenhub" | "deepseek" | "openai" | null;
  available_providers?: Array<"vio" | "textgenhub" | "deepseek" | "openai">;
}

export interface DailyCardResponse {
  entry: import("./types").PackEntry;
  effective_mode: UserSettings["sampling_mode"];
  fallback_reason: string | null;
  local_date: string;
  viewed_at: string | null;
}

export interface PracticeSession {
  session_id: string;
  prompt: string;
  question_source?: "ai" | "template";
}

export interface AssessmentResult {
  session_id: string;
  observations: Array<{
    entry_id: string;
    lemma: string | undefined;
    sense_id: string | null;
    outcome: "correct" | "incorrect" | "uncertain";
    kind: "spontaneous_active" | "cued_active" | "receptive";
  }>;
}

export interface TranslationResult {
  entry_id: string;
  target_language: string;
  source: "ai";
  translations: Array<{ sense_id: string; translations: string[] }>;
}

export class AtlasApi {
  readonly configured: boolean;
  private readonly baseUrl: string;

  constructor(baseUrl = import.meta.env.VITE_API_BASE_URL ?? "") {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.configured = Boolean(this.baseUrl);
  }

  progress(languageId: string): Promise<ProgressResponse> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/progress`);
  }

  settings(languageId: string): Promise<UserSettings> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/settings`);
  }

  daily(languageId: string): Promise<DailyCardResponse> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/daily`);
  }

  translate(languageId: string, entryId: string, targetLanguage: string): Promise<TranslationResult> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/translate`, {
      method: "POST",
      body: JSON.stringify({ entry_id: entryId, target_language: targetLanguage }),
      headers: { "X-External-Processing-Consent": "true" },
    });
  }

  acknowledgeDaily(languageId: string, entryId: string): Promise<{ viewed: boolean; entry_id: string; local_date: string }> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/daily/view`, { method: "POST", body: JSON.stringify({ entry_id: entryId }) });
  }

  createSession(languageId: string, clusterId?: string, generateWithAi = false): Promise<PracticeSession> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/sessions`, {
      method: "POST",
      body: JSON.stringify({ cluster_id: clusterId, generate_with_ai: generateWithAi }),
      ...(generateWithAi ? { headers: { "X-External-Processing-Consent": "true" } } : {}),
    });
  }

  transcribe(languageId: string, sessionId: string, audio: Blob, locale: string): Promise<{ transcript: string; speech_proof: string | null }> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/transcribe`, {
      method: "POST",
      body: audio,
      headers: { "Content-Type": audio.type || "audio/webm", "X-External-Processing-Consent": "true", "X-Practice-Session": sessionId, "Accept-Language": locale },
    });
  }

  assess(
    languageId: string,
    sessionId: string,
    body: { transcript: string; speech_proof?: string; modality: "speech" | "text"; confirmed: true },
    idempotencyKey: string,
  ): Promise<AssessmentResult> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/sessions/${encodeURIComponent(sessionId)}/assess`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Idempotency-Key": idempotencyKey, "X-External-Processing-Consent": "true" },
    });
  }

  saveSettings(languageId: string, value: Pick<UserSettings, "sampling_mode" | "timezone"> & Partial<Pick<UserSettings, "llm_provider">>): Promise<UserSettings> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/settings`, { method: "PUT", body: JSON.stringify(value) });
  }

  export(languageId: string): Promise<unknown> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/export`);
  }

  reset(languageId: string): Promise<{ reset: boolean; language_id: string }> {
    return this.request(`/v1/${encodeURIComponent(languageId)}/progress`, { method: "DELETE", body: JSON.stringify({ confirm: true }) });
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.configured) throw new Error("Private API is not configured");
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      credentials: "include",
      headers: { "Content-Type": "application/json", ...init.headers },
    });
    const payload: unknown = await response.json();
    if (!response.ok) {
      const message = typeof payload === "object" && payload !== null && "message" in payload && typeof payload.message === "string"
        ? payload.message
        : `API request failed (${response.status})`;
      throw new Error(message);
    }
    return payload as T;
  }
}
