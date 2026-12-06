import { afterEach, describe, expect, it, vi } from "vitest";
import { createProviders, FakeProviders } from "../src/providers";

describe("assessment providers", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("keeps external operations disabled unless explicitly configured", () => {
    expect(() => createProviders({ PROVIDER_MODE: "disabled", OPENAI_API_KEY: "", LLM_MODEL: "", STT_MODEL: "" }))
      .toThrow("External providers are not configured");
  });

  it("returns deterministic fake transcription and structured output without a network call", async () => {
    const fake = new FakeProviders({ observations: [{ entry_id: "en:1", outcome: "correct" }] }, "synthetic transcript");
    await expect(fake.transcribe(new Blob(["fake audio"]), "en-GB")).resolves.toBe("synthetic transcript");
    await expect(fake.generateStructured("", "", {})).resolves.toEqual({ observations: [{ entry_id: "en:1", outcome: "correct" }] });
  });

  it("routes VIO to its configured endpoint and VocabAtlas agent without using its key for transcription", async () => {
    const fetchMock = vi.fn(async () => Response.json({ choices: [{ message: { content: '```json\n{"ok":true}\n```' } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = createProviders({ PROVIDER_MODE: "vio", OPENAI_API_KEY: "", LLM_MODEL: "", STT_MODEL: "", VIO_BASE_URL: "https://vio.example/v1", VIO_API_KEY: "test-vio-key" });
    await expect(provider.generateStructured("system", "user", { type: "object" })).resolves.toEqual({ ok: true });
    const [url, options] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://vio.example/v1/chat/completions");
    expect(JSON.parse(String(options.body)).model).toBe("VocabAtlas");
    expect(() => createProviders({ PROVIDER_MODE: "vio", OPENAI_API_KEY: "", LLM_MODEL: "", STT_MODEL: "", VIO_BASE_URL: "http://remote.example/v1", VIO_API_KEY: "test-key" })).toThrow(/HTTPS/);
    await expect(provider.transcribe(new Blob(["audio"]), "en-GB")).rejects.toThrow("not configured");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("routes DeepSeek generation to the DeepSeek API", async () => {
    const fetchMock = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ choices: [{ message: { content: '{"ok":true}' } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = createProviders({ PROVIDER_MODE: "deepseek", OPENAI_API_KEY: "", LLM_MODEL: "", STT_MODEL: "", DEEPSEEK_API_KEY: "test-deepseek-key" });
    await expect(provider.generateStructured("system", "user", {})).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.deepseek.com/chat/completions");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({ model: "deepseek-flash", response_format: { type: "json_object" } });
  });

  it("routes TextGenHub through an authenticated bridge and rejects insecure remote URLs", async () => {
    const fetchMock = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ choices: [{ message: { content: '{"ok":true}' } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const env = { PROVIDER_MODE: "textgenhub", OPENAI_API_KEY: "", LLM_MODEL: "", STT_MODEL: "", TEXTGENHUB_BRIDGE_URL: "http://127.0.0.1:8766/v1", TEXTGENHUB_BRIDGE_TOKEN: "test-token" };
    await expect(createProviders(env).generateStructured("system", "user", {})).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toBe("http://127.0.0.1:8766/v1/chat/completions");
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({ Authorization: "Bearer test-token" });
    expect(() => createProviders({ ...env, TEXTGENHUB_BRIDGE_URL: "http://example.test/v1" })).toThrow(/HTTPS/);
  });
});
