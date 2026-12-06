import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { loadPack, loadPackEntry, loadPackNeighbors } from "../src/packs";

async function hash(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("language pack loading", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("loads only assets whose bytes match the manifest checksums", async () => {
    const entries = JSON.stringify([{ id: "en:one", lemma: "word", cluster_id: "c1" }]);
    const clusters = JSON.stringify([{ id: "c1", label: "Topic", x: 0.5, y: 0.5 }]);
    const neighbors = JSON.stringify({ "en:one": [] });
    const manifest = JSON.stringify({
      language_id: "en",
      entry_count: 1,
      default_locale: "en-GB",
      pronunciation_variants: [],
      assessment_prompt_templates: ["Tell a story."],
      assets: {
        entries: { path: "entries.json", sha256: await hash(entries) },
        clusters: { path: "clusters.json", sha256: await hash(clusters) },
        neighbors: { path: "neighbors.json", sha256: await hash(neighbors) },
      },
    });
    const assets = new Map([
      ["https://packs.example/packs/index.json", JSON.stringify({ packs: [{ language_id: "en", manifest: "en/manifest.json" }] })],
      ["https://packs.example/packs/en/manifest.json", manifest],
      ["https://packs.example/packs/en/entries.json", entries],
      ["https://packs.example/packs/en/clusters.json", clusters],
      ["https://packs.example/packs/en/neighbors.json", neighbors],
    ]);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const body = assets.get(String(input));
      return body ? new Response(body) : new Response("missing", { status: 404 });
    }));
    const pack = await loadPack("en", { PACKS_ORIGIN: "https://packs.example" });
    expect(pack?.entries[0].lemma).toBe("word");
  });

  it("rejects a tampered asset", async () => {
    const entries = "[]";
    const manifest = JSON.stringify({
      language_id: "qaa",
      entry_count: 1,
      default_locale: "qaa",
      pronunciation_variants: [],
      assessment_prompt_templates: ["Tell a story."],
      assets: {
        entries: { path: "entries.json", sha256: await hash(entries) },
        clusters: { path: "clusters.json", sha256: await hash("[]") },
        neighbors: { path: "neighbors.json", sha256: await hash("{}") },
      },
    });
    const assets = new Map([
      ["https://tampered.example/packs/index.json", JSON.stringify({ packs: [{ language_id: "qaa", manifest: "qaa/manifest.json" }] })],
      ["https://tampered.example/packs/qaa/manifest.json", manifest],
      ["https://tampered.example/packs/qaa/entries.json", "[{\"id\":\"qaa:one\"}]"],
      ["https://tampered.example/packs/qaa/clusters.json", "[]"],
      ["https://tampered.example/packs/qaa/neighbors.json", "{}"],
    ]);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const body = assets.get(String(input));
      return body ? new Response(body) : new Response("missing", { status: 404 });
    }));
    expect(await loadPack("qaa", { PACKS_ORIGIN: "https://tampered.example" })).toBeNull();
  });

  it("loads compact entries and fetches only the requested neighbor shard", async () => {
    const entries = JSON.stringify([
      ["en:one", "one", "c1", ["ones"], 1, [["s1", "noun", "first"]], null],
      ["en:two", "two", "c1", [], 2, [["s2", "noun", "second"]], null],
    ]);
    const clusters = JSON.stringify([{ id: "c1", label: "Topic", x: 0.5, y: 0.5 }]);
    const shard = JSON.stringify({ "en:one": { entry: { id: "en:one", lemma: "one", cluster_id: "c1", forms: [], frequency_rank: 1, senses: [{ id: "s1", pos: "noun", definition: "first", examples: ["example"], source_id: "test" }], pronunciations: [], x: 0.3, y: 0.4 }, neighbors: ["en:two"] } });
    const shardName = `neighbors_${([...new TextEncoder().encode("en:one")].reduce((sum, byte) => sum + byte, 0) % 16).toString(16).padStart(2, "0")}`;
    const manifest = JSON.stringify({
      language_id: "en", entry_count: 2, default_locale: "en", pronunciation_variants: [], assessment_prompt_templates: ["Tell a story."],
      assets: {
        entries_worker: { path: "entries_worker.json", sha256: await hash(entries) },
        clusters: { path: "clusters.json", sha256: await hash(clusters) },
        [shardName]: { path: `${shardName}.json`, sha256: await hash(shard) },
      },
    });
    const assets = new Map([
      ["https://compact.example/packs/index.json", JSON.stringify({ packs: [{ language_id: "en", manifest: "en/manifest.json" }] })],
      ["https://compact.example/packs/en/manifest.json", manifest],
      ["https://compact.example/packs/en/entries_worker.json", entries],
      ["https://compact.example/packs/en/clusters.json", clusters],
      [`https://compact.example/packs/en/${shardName}.json`, shard],
    ]);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const body = assets.get(String(input));
      return body ? new Response(body) : new Response("missing", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const pack = await loadPack("en", { PACKS_ORIGIN: "https://compact.example" });
    expect(pack?.entries[0]).toMatchObject({ lemma: "one", senses: [{ id: "s1", definition: "first" }] });
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes(shardName))).toBe(false);
    await expect(loadPackNeighbors(pack!, ["en:one"])).resolves.toEqual({ "en:one": ["en:two"] });
    expect((await loadPackEntry(pack!, "en:one")).senses[0].examples).toEqual(["example"]);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes(shardName))).toBe(true);
  });

  it("loads generated synthetic Worker assets and a neighbor shard", async () => {
    const source = fileURLToPath(new URL("../../", import.meta.url));
    const root = mkdtempSync(join(tmpdir(), "vocab-worker-"));
    try {
      // The Python generator and Worker reader must agree on the real wire format.
      execFileSync(process.env.PYTHON || (process.platform === "win32" ? "python" : "python3"),
        ["-m", "vocab_atlas", "build", "--lang", "en", "--fixture", "--limit", "100", "--out", join(root, "packs", "en")],
        { cwd: source, env: { ...process.env, PYTHONPATH: join(source, "src") } });
      writeFileSync(join(root, "packs", "index.json"), JSON.stringify({ packs: [{ language_id: "en", manifest: "en/manifest.json" }] }));
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input)).pathname.replace(/^\//, "");
        try { return new Response(await readFile(join(root, path))); }
        catch { return new Response("missing", { status: 404 }); }
      });
      vi.stubGlobal("fetch", fetchMock);
      const pack = await loadPack("en", { PACKS_ORIGIN: "https://generated-fixture.example" });
      expect(pack?.entries.length).toBe(100);
      const entry = pack!.entries[0];
      const full = await loadPackEntry(pack!, entry.id);
      expect(full.id).toBe(entry.id);
      expect(full.senses.length).toBeGreaterThan(0);
      expect(full.x).not.toBe(0);
      const neighbors = await loadPackNeighbors(pack!, [entry.id]);
      expect(neighbors[entry.id].length).toBeGreaterThan(0);
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/neighbors.json"))).toBe(false);
      expect(fetchMock.mock.calls.some(([url]) => /neighbors_[0-9a-f]{2}\.json$/.test(String(url)))).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 30_000);
});
