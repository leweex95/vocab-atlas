import type { ProgressRecord, ProgressResponse } from "./api";
import type { LanguagePack } from "./types";

export function coveragePercent(progress: ProgressResponse): number {
  return progress.counts.pack_size ? Math.round((progress.counts.assessed / progress.counts.pack_size) * 100) : 0;
}

export function canonicalProgress(pack: LanguagePack, progress: ProgressResponse): ProgressResponse {
  const validIds = new Set(pack.entries.map((entry) => entry.id));
  const merged = new Map<string, ProgressRecord>();
  for (const record of progress.progress) {
    const id = pack.aliases?.[record.entry_id] ?? record.entry_id;
    if (!validIds.has(id)) continue;
    const previous = merged.get(id);
    if (!previous) {
      merged.set(id, { ...record, entry_id: id });
      continue;
    }
    const assessmentIsNewer = Boolean(record.last_tested_at && (!previous.last_tested_at || record.last_tested_at > previous.last_tested_at));
    const status = assessmentIsNewer ? record.status : previous.last_tested_at ? previous.status : record.status === "exposed" ? "exposed" : previous.status;
    merged.set(id, {
      entry_id: id, status,
      exposure_count: previous.exposure_count + record.exposure_count,
      correct_active_count: previous.correct_active_count + record.correct_active_count,
      correct_passive_count: previous.correct_passive_count + record.correct_passive_count,
      incorrect_count: previous.incorrect_count + record.incorrect_count,
      last_seen_at: [previous.last_seen_at, record.last_seen_at].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
      last_tested_at: [previous.last_tested_at, record.last_tested_at].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
      next_review_at: [previous.next_review_at, record.next_review_at].filter((value): value is string => Boolean(value)).sort()[0] ?? null,
    });
  }
  const records = [...merged.values()];
  return {
    progress: records,
    counts: {
      mastered: records.filter((record) => record.status === "mastered").length,
      assessed: records.filter((record) => record.status !== "unassessed" && record.status !== "exposed").length,
      pack_size: pack.entries.length,
    },
  };
}
