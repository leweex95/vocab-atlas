export interface Providers {
  transcribe(audio: Blob, locale: string): Promise<string>;
  generateStructured(system: string, user: string, schema: Record<string, unknown>): Promise<unknown>;
}

export interface ProviderEnvironment {
  PROVIDER_MODE: string;
  OPENAI_API_KEY: string;
  LLM_MODEL: string;
  STT_MODEL: string;
  VIO_BASE_URL?: string;
  VIO_API_KEY?: string;
  API_TOKEN?: string;
  VIO_AGENT?: string;
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_MODEL?: string;
  TEXTGENHUB_BRIDGE_URL?: string;
  TEXTGENHUB_BRIDGE_TOKEN?: string;
}

export class OpenAiProvider implements Providers {
  constructor(
    private readonly apiKey: string,
    private readonly llmModel: string,
    private readonly sttModel: string,
    private readonly baseUrl = "https://api.openai.com/v1",
    private readonly speechApiKey: string | undefined = apiKey,
    private readonly outputMode: "schema" | "json" | "prompt" = "schema",
    private readonly timeoutMs = 25_000,
  ) {}

  async transcribe(audio: Blob, locale: string): Promise<string> {
    if (!this.speechApiKey) throw new Error("Speech transcription provider is not configured");
    const form = new FormData();
    const extension: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg", "audio/wav": "wav", "audio/mpeg": "mp3" };
    const mediaType = audio.type.split(";")[0].trim().toLocaleLowerCase();
    form.append("file", audio, `recording.${extension[mediaType] ?? "webm"}`);
    form.append("model", this.sttModel);
    form.append("language", locale.split("-")[0]);
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.speechApiKey}` },
      body: form,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error("Speech transcription provider failed");
    const result = await response.json() as { text?: string };
    if (typeof result.text !== "string") throw new Error("Speech transcription response was invalid");
    return result.text;
  }

  async generateStructured(system: string, user: string, schema: Record<string, unknown>): Promise<unknown> {
    const response = await fetch(`${this.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.llmModel,
        max_tokens: 1200,
        temperature: 0,
        ...(this.outputMode === "schema" ? { response_format: { type: "json_schema", json_schema: { name: "assessment", strict: true, schema } } }
          : this.outputMode === "json" ? { response_format: { type: "json_object" }, thinking: { type: "disabled" } } : {}),
        messages: [{ role: "system", content: this.outputMode === "schema" ? system : `${system}\nReturn a JSON object matching this schema: ${JSON.stringify(schema)}` }, { role: "user", content: user }],
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error("Assessment provider failed");
    const result = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = result.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("Assessment provider response was invalid");
    const cleaned = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    try { return JSON.parse(cleaned); }
    catch { return null; }
  }
}

export class FakeProviders implements Providers {
  private readonly outputs: unknown[];

  constructor(observations: unknown | unknown[] = { observations: [] }, private readonly transcript = "synthetic transcript") {
    this.outputs = Array.isArray(observations) ? [...observations] : [observations];
  }

  async transcribe(_audio: Blob, _locale: string): Promise<string> {
    return this.transcript;
  }

  async generateStructured(_system: string, _user: string, _schema: Record<string, unknown>): Promise<unknown> {
    return this.outputs.shift() ?? { observations: [] };
  }
}

export function createProviders(env: ProviderEnvironment): Providers {
  if (env.PROVIDER_MODE === "openai" && env.OPENAI_API_KEY) {
    return new OpenAiProvider(env.OPENAI_API_KEY, env.LLM_MODEL || "gpt-4o-mini", env.STT_MODEL || "whisper-1");
  }
  if (env.PROVIDER_MODE === "vio" && (env.VIO_API_KEY || env.API_TOKEN) && env.VIO_BASE_URL) {
    const url = new URL(env.VIO_BASE_URL);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error("VIO must use HTTPS or loopback HTTP");
    }
    return new OpenAiProvider((env.VIO_API_KEY || env.API_TOKEN)!, env.VIO_AGENT || "VocabAtlas", env.STT_MODEL || "whisper-1", url.toString(), env.OPENAI_API_KEY || "", "prompt");
  }
  if (env.PROVIDER_MODE === "deepseek" && env.DEEPSEEK_API_KEY) {
    return new OpenAiProvider(env.DEEPSEEK_API_KEY, env.DEEPSEEK_MODEL || "deepseek-flash", env.STT_MODEL || "whisper-1", "https://api.deepseek.com", env.OPENAI_API_KEY || "", "json");
  }
  if (env.PROVIDER_MODE === "textgenhub" && env.TEXTGENHUB_BRIDGE_TOKEN && env.TEXTGENHUB_BRIDGE_URL) {
    const url = new URL(env.TEXTGENHUB_BRIDGE_URL);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error("TextGenHub bridge must use HTTPS or loopback HTTP");
    }
    return new OpenAiProvider(env.TEXTGENHUB_BRIDGE_TOKEN, "chatgpt", env.STT_MODEL || "whisper-1", url.toString(), env.OPENAI_API_KEY || "", "prompt", 150_000);
  }
  throw new Error("External providers are not configured");
}

export const OBSERVATION_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["observations"],
  properties: {
    observations: {
      type: "array",
      maxItems: 30,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["entry_id", "sense_id", "quote", "outcome", "kind", "reason"],
        properties: {
          entry_id: { type: "string" },
          sense_id: { type: ["string", "null"] },
          quote: { type: "string" },
          outcome: { type: "string", enum: ["correct", "incorrect", "uncertain"] },
          kind: { type: "string", enum: ["spontaneous_active", "cued_active", "receptive"] },
          reason: { type: "string" },
        },
      },
    },
  },
};
