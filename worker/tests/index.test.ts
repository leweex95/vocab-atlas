import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import * as auth from "../src/auth";
import * as packs from "../src/packs";
import * as providers from "../src/providers";

describe("health endpoint", () => {
  it("returns only minimal health status", async () => {
    const response = await worker.fetch(new Request("https://example.test/health"), {} as Env);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("rejects private routes without an Access identity", async () => {
    const response = await worker.fetch(new Request("https://example.test/v1/en/progress"), {
      PAGES_ORIGIN: "https://pages.example",
      PACKS_ORIGIN: "https://pages.example",
      ACCESS_ISSUER: "https://team.example",
      ACCESS_AUD: "aud",
      ALLOWED_USERS: "user@example.test",
    } as Env);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "unauthorized" });
  });

  it("rejects a browser origin other than the configured Pages origin", async () => {
    const response = await worker.fetch(new Request("https://example.test/v1/en/progress", { headers: { Origin: "https://attacker.example" } }), {
      PAGES_ORIGIN: "https://pages.example",
      PACKS_ORIGIN: "https://pages.example",
      ACCESS_ISSUER: "https://team.example",
      ACCESS_AUD: "aud",
      ALLOWED_USERS: "user@example.test",
    } as Env);
    expect(response.status).toBe(403);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

describe("session question consent", () => {
  afterEach(() => vi.restoreAllMocks());

  function setup(selectedProvider: string | null = null) {
    vi.spyOn(auth, "authenticate").mockResolvedValue("user");
    const entries = Array.from({ length: 10 }, (_, index) => ({
      id: `en:item${index}`, lemma: `item${index}`, cluster_id: "c1", forms: [], frequency_rank: index + 1,
      senses: [{ id: "sense", definition: "a fictional test item", pos: "noun", examples: [], source_id: "test" }],
      pronunciations: [], x: 0.5, y: 0.5,
    }));
    vi.spyOn(packs, "loadPack").mockResolvedValue({
      manifest: { language_id: "en", entry_count: entries.length, default_locale: "en", pronunciation_variants: [], assessment_prompt_templates: ["Tell a story"], assets: {} },
      entries, clusters: [{ id: "c1", label: "planning", x: 0.5, y: 0.5 }], neighbors: {},
    });
    const fake = new providers.FakeProviders({ question: "What happened during your recent project?" });
    const createProvider = vi.spyOn(providers, "createProviders").mockReturnValue(fake);
    const database = {
      prepare(sql: string) {
        return { bind: () => ({
          all: async () => ({ results: [] }),
          first: async () => sql.includes("request_budgets") ? { request_count: 1 }
            : sql.includes("SELECT llm_provider") ? { llm_provider: selectedProvider } : null,
          run: async () => ({}),
        }) };
      },
    } as unknown as D1Database;
    return { env: { DB: database, PAGES_ORIGIN: "https://pages.example", DAILY_PROVIDER_BUDGET: "10" } as Env, createProvider };
  }

  it("uses a prepared question without contacting a provider by default", async () => {
    const { env, createProvider } = setup();
    const response = await worker.fetch(new Request("https://api.example/v1/en/sessions", { method: "POST", body: "{}" }), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ question_source: "template" });
    expect(createProvider).not.toHaveBeenCalled();
  });

  it("requires consent before requesting an AI-generated question", async () => {
    const { env, createProvider } = setup();
    const denied = await worker.fetch(new Request("https://api.example/v1/en/sessions", { method: "POST", body: JSON.stringify({ generate_with_ai: true }) }), env);
    expect(denied.status).toBe(400);
    expect(createProvider).not.toHaveBeenCalled();
    const allowed = await worker.fetch(new Request("https://api.example/v1/en/sessions", {
      method: "POST", headers: { "X-External-Processing-Consent": "true" }, body: JSON.stringify({ generate_with_ai: true }),
    }), env);
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({ question_source: "ai", prompt: "What happened during your recent project?" });
    expect(createProvider).toHaveBeenCalledOnce();
  });

  it("requires consent and returns only valid AI-generated translations", async () => {
    const { env, createProvider } = setup();
    createProvider.mockReturnValue(new providers.FakeProviders({ translations: [{ sense_id: "sense", translations: ["teszt"] }] }));
    const body = JSON.stringify({ entry_id: "en:item0", target_language: "hu" });
    const denied = await worker.fetch(new Request("https://api.example/v1/en/translate", { method: "POST", body }), env);
    expect(denied.status).toBe(400);
    expect(createProvider).not.toHaveBeenCalled();
    const allowed = await worker.fetch(new Request("https://api.example/v1/en/translate", {
      method: "POST", headers: { "X-External-Processing-Consent": "true" }, body,
    }), env);
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({ entry_id: "en:item0", target_language: "hu", source: "ai", translations: [{ sense_id: "sense", translations: ["teszt"] }] });
  });

  it("uses the selected provider and preserves it when older clients save settings", async () => {
    const { env, createProvider } = setup("vio");
    const question = await worker.fetch(new Request("https://api.example/v1/en/sessions", {
      method: "POST", headers: { "X-External-Processing-Consent": "true" }, body: JSON.stringify({ generate_with_ai: true }),
    }), env);
    expect(question.status).toBe(200);
    expect(createProvider).toHaveBeenCalledWith(expect.objectContaining({ PROVIDER_MODE: "vio" }));
    const settings = await worker.fetch(new Request("https://api.example/v1/en/settings", {
      method: "PUT", body: JSON.stringify({ sampling_mode: "random", timezone: "Europe/Budapest" }),
    }), env);
    expect(settings.status).toBe(200);
    expect(await settings.json()).toMatchObject({ llm_provider: "vio" });
  });
});
