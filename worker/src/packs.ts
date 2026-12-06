export interface PackRecord {
  id: string;
  canonical_id?: string;
  lemma: string;
  cluster_id: string;
  forms: string[];
  frequency_rank: number | null;
  senses: Array<{ id: string; definition: string; pos: string; examples: string[]; source_id: string }>;
  pronunciations: Array<{ variant_id: string; ipa: string | null; audio_url: string | null }>;
  x: number;
  y: number;
}

export interface PackData {
  manifest: { language_id: string; pack_version?: string; entry_count: number; default_locale: string; pronunciation_variants: Array<{ locale: string }>; assessment_prompt_templates: string[]; assessment_topic_templates?: string[]; assets: Record<string, { path: string; sha256: string }> };
  entries: PackRecord[];
  clusters: Array<{ id: string; label: string; representative_entry_ids?: string[]; x: number; y: number }>;
  neighbors?: Record<string, string[]>;
  assetRoot?: string;
}

interface PackEnvironment {
  PACKS_ORIGIN: string;
}

const packCache = new Map<string, { expiresAt: number; data: PackData }>();

async function readAsset<T>(manifest: PackData["manifest"], directory: string, name: string): Promise<T | null> {
  const asset = manifest.assets?.[name];
  if (!asset?.path || asset.path.includes("..") || asset.path.startsWith("/") || !/^[0-9a-f]{64}$/.test(asset.sha256)) return null;
  const root = new URL(directory);
  const url = new URL(asset.path, root);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return null;
  const response = await fetch(url);
  if (!response.ok) throw new Error("Pack assets unavailable");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.buffer as ArrayBuffer));
  const actual = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actual !== asset.sha256) return null;
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

type CompactEntry = [string, string, string, string[], number | null, Array<[string, string, string]>, string | null];
type ShardRecord = string[] | { entry: PackRecord; neighbors: string[] };

function neighborAssetName(pack: PackData, id: string): string {
  const index = new TextEncoder().encode(id).reduce((sum, byte) => sum + byte, 0) % 16;
  const name = `neighbors_${index.toString(16).padStart(2, "0")}`;
  return pack.manifest.assets[name] ? name : "neighbors";
}

export async function loadPackEntry(pack: PackData, entryId: string): Promise<PackRecord> {
  const compact = pack.entries.find((entry) => entry.id === entryId);
  if (!compact) throw new Error("Entry is not in this pack");
  const name = neighborAssetName(pack, entryId);
  if (name === "neighbors" || !pack.assetRoot) return compact;
  const data = await readAsset<Record<string, ShardRecord>>(pack.manifest, pack.assetRoot, name);
  const record = data?.[entryId];
  if (!record || Array.isArray(record) || !record.entry || record.entry.id !== entryId) throw new Error("Entry shard invalid");
  return record.entry;
}

export async function loadPackNeighbors(pack: PackData, entryIds: string[]): Promise<Record<string, string[]>> {
  if (!entryIds.length) return {};
  if (pack.neighbors) return Object.fromEntries(entryIds.map((id) => [id, pack.neighbors?.[id] ?? []]));
  if (!pack.assetRoot) throw new Error("Pack asset directory unavailable");
  const known = new Set(pack.entries.map((entry) => entry.id));
  const aliases = new Map(pack.entries.filter((entry) => entry.canonical_id).map((entry) => [entry.id, entry.canonical_id!]));
  const result: Record<string, string[]> = {};
  const groups = new Map<string, string[]>();
  for (const id of entryIds) {
    const name = neighborAssetName(pack, id);
    groups.set(name, [...(groups.get(name) ?? []), id]);
  }
  for (const [name, ids] of groups) {
    const data = await readAsset<Record<string, ShardRecord>>(pack.manifest, pack.assetRoot, name);
    if (!data || typeof data !== "object") throw new Error("Neighbor asset invalid");
    for (const id of ids) {
      const record = data[id];
      const neighbors = Array.isArray(record) ? record : record?.neighbors;
      if (!Array.isArray(neighbors) || neighbors.length > 20 || neighbors.some((neighbor) => !known.has(neighbor))) throw new Error("Neighbor record invalid");
      result[id] = [...new Set(neighbors.map((neighbor) => aliases.get(neighbor) ?? neighbor))].filter((neighbor) => neighbor !== id);
    }
  }
  return result;
}

export async function loadPack(languageId: string, env: PackEnvironment): Promise<PackData | null> {
  const base = env.PACKS_ORIGIN.replace(/\/$/, "");
  const cacheKey = `${base}:${languageId}`;
  const cached = packCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const baseUrl = new URL(base);
  const indexResponse = await fetch(new URL("packs/index.json", `${baseUrl.href.replace(/\/$/, "")}/`));
  if (!indexResponse.ok) throw new Error("Pack index unavailable");
  const index = await indexResponse.json() as { packs?: Array<{ language_id: string; manifest: string }> };
  const item = index.packs?.find((pack) => pack.language_id === languageId);
  if (!item || !/^[A-Za-z0-9-]+\/manifest\.json$/.test(item.manifest)) return null;
  const packsRoot = new URL("packs/", `${baseUrl.href.replace(/\/$/, "")}/`);
  const manifestUrl = new URL(item.manifest, packsRoot);
  if (manifestUrl.origin !== baseUrl.origin || !manifestUrl.pathname.startsWith(packsRoot.pathname)) return null;
  const manifestResponse = await fetch(manifestUrl);
  if (!manifestResponse.ok) throw new Error("Pack manifest unavailable");
  const manifest = await manifestResponse.json() as PackData["manifest"];
  if (manifest.language_id !== languageId || !Number.isInteger(manifest.entry_count)) return null;
  const directory = new URL(item.manifest.replace(/manifest\.json$/, ""), packsRoot).href;
  const compact = Boolean(manifest.assets.entries_worker);
  const [rawEntries, clusters] = await Promise.all([
    readAsset<PackRecord[] | CompactEntry[]>(manifest, directory, compact ? "entries_worker" : "entries"),
    readAsset<PackData["clusters"]>(manifest, directory, "clusters"),
  ]);
  if (!rawEntries || !clusters || !Array.isArray(rawEntries)) return null;
  const entries = rawEntries as unknown as PackRecord[];
  if (compact) {
    for (let index = 0; index < entries.length; index += 1) {
      const [id, lemma, clusterId, forms, rank, senses, canonicalId] = entries[index] as unknown as CompactEntry;
      entries[index] = {
        id, lemma, cluster_id: clusterId, forms, frequency_rank: rank,
        senses: senses.map(([senseId, pos, definition]) => ({ id: senseId, pos, definition, examples: [], source_id: "" })),
        pronunciations: [], x: 0, y: 0, ...(canonicalId ? { canonical_id: canonicalId } : {}),
      };
    }
  }
  if (!Array.isArray(entries) || entries.length !== manifest.entry_count) return null;
  const entryIds = new Set(entries.map((entry) => entry.id));
  if (entryIds.size !== entries.length || entries.some((entry) => !entry.id.startsWith(`${languageId}:`))) return null;
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  if (entries.some((entry) => entry.canonical_id && (entry.canonical_id === entry.id
    || !entriesById.has(entry.canonical_id) || entriesById.get(entry.canonical_id)?.canonical_id))) return null;
  if (!Array.isArray(clusters)) return null;
  const clusterIds = new Set(clusters.map((cluster) => cluster.id));
  if (clusterIds.size !== clusters.length || entries.some((entry) => !clusterIds.has(entry.cluster_id))) return null;
  const data = { manifest, entries, clusters, assetRoot: directory };
  packCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, data });
  return data;
}
