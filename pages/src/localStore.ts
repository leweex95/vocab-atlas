import type { DailyCardResponse, ProgressRecord, ProgressResponse } from "./api";
import type { LanguagePack } from "./types";

interface LocalState {
  daily: Record<string, { entry_id: string; viewed_at: string | null }>;
  timezone?: string;
}

function key(languageId: string): string {
  return `vocab-atlas:local:${languageId}`;
}

function read(storage: Storage, languageId: string): LocalState {
  const raw = storage.getItem(key(languageId));
  if (!raw) return { daily: {} };
  const state = JSON.parse(raw) as LocalState;
  if (!state || typeof state.daily !== "object" || !state.daily) throw new Error("Local progress data is invalid.");
  return state;
}

export function localDate(now: Date, timezone = "Europe/Budapest"): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function localDaily(pack: LanguagePack, storage: Storage, date: string): DailyCardResponse {
  const state = read(storage, pack.manifest.language_id);
  let saved = state.daily[date];
  if (saved && pack.aliases?.[saved.entry_id]) {
    saved.entry_id = pack.aliases[saved.entry_id];
    storage.setItem(key(pack.manifest.language_id), JSON.stringify(state));
  }
  let entry = saved && pack.entries.find((item) => item.id === saved.entry_id);
  if (!entry) {
    let hash = 2166136261;
    for (const character of `${pack.manifest.language_id}:${date}`) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
    const frequent = pack.entries.filter((item) => item.frequency_rank !== null && item.frequency_rank <= 20_000);
    const pool = frequent.length ? frequent : pack.entries;
    entry = pool[(hash >>> 0) % pool.length];
    if (!entry) throw new Error("No words are available for a daily card.");
    saved = { entry_id: entry.id, viewed_at: null };
    state.daily[date] = saved;
    storage.setItem(key(pack.manifest.language_id), JSON.stringify(state));
  }
  return { entry, effective_mode: "random", fallback_reason: null, local_date: date, viewed_at: saved.viewed_at };
}

export function acknowledgeLocalDaily(storage: Storage, languageId: string, date: string, entryId: string, now: Date): void {
  const state = read(storage, languageId);
  const saved = state.daily[date];
  if (!saved || saved.entry_id !== entryId) throw new Error("The daily card has changed. Reload it before marking it viewed.");
  if (!saved.viewed_at) {
    saved.viewed_at = now.toISOString();
    storage.setItem(key(languageId), JSON.stringify(state));
  }
}

export function localProgress(pack: LanguagePack, storage: Storage): ProgressResponse {
  const state = read(storage, pack.manifest.language_id);
  const validIds = new Set(pack.entries.map((entry) => entry.id));
  const records = new Map<string, ProgressRecord>();
  for (const card of Object.values(state.daily)) {
    const entryId = pack.aliases?.[card.entry_id] ?? card.entry_id;
    if (!card.viewed_at || !validIds.has(entryId)) continue;
    const record = records.get(entryId) ?? {
      entry_id: entryId, status: "exposed", exposure_count: 0, correct_active_count: 0,
      correct_passive_count: 0, incorrect_count: 0, last_seen_at: null, last_tested_at: null, next_review_at: null,
    };
    record.exposure_count += 1;
    if (!record.last_seen_at || card.viewed_at > record.last_seen_at) record.last_seen_at = card.viewed_at;
    records.set(entryId, record);
  }
  return { progress: [...records.values()], counts: { mastered: 0, assessed: 0, pack_size: pack.entries.length } };
}

export function localTimezone(storage: Storage, languageId: string): string {
  return read(storage, languageId).timezone ?? "Europe/Budapest";
}

export function saveLocalTimezone(storage: Storage, languageId: string, timezone: string): void {
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }).format(); }
  catch { throw new Error("Invalid IANA time zone."); }
  const state = read(storage, languageId);
  state.timezone = timezone;
  storage.setItem(key(languageId), JSON.stringify(state));
}

export function exportLocal(storage: Storage, languageId: string): unknown {
  return { language_id: languageId, ...read(storage, languageId) };
}

export function resetLocal(storage: Storage, languageId: string): void {
  storage.removeItem(key(languageId));
}