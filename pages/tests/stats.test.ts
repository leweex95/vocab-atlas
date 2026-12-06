import { describe, expect, it } from "vitest";
import { canonicalProgress, coveragePercent } from "../src/stats";
import type { ProgressRecord, ProgressResponse } from "../src/api";
import type { LanguagePack } from "../src/types";

describe("progress statistics", () => {
  it("reports assessed coverage against pack size without estimating total vocabulary", () => {
    const progress = { progress: [], counts: { mastered: 4, assessed: 25, pack_size: 100 } } as ProgressResponse;
    expect(coveragePercent(progress)).toBe(25);
    expect(coveragePercent({ progress: [], counts: { mastered: 0, assessed: 0, pack_size: 0 } })).toBe(0);
  });

  it("retains alias evidence on the base word without counting exposure as assessed", () => {
    const pack = { entries: [{ id: "base" }], aliases: { alias: "base" } } as unknown as LanguagePack;
    const base = { entry_id: "base", status: "exposed", exposure_count: 1, correct_active_count: 0, correct_passive_count: 0, incorrect_count: 0, last_seen_at: "2026-01-03", last_tested_at: null, next_review_at: null } as ProgressRecord;
    const alias = { ...base, entry_id: "alias", status: "partial", correct_active_count: 1, last_tested_at: "2026-01-02" } as ProgressRecord;
    const result = canonicalProgress(pack, { progress: [base, alias], counts: { mastered: 0, assessed: 1, pack_size: 2 } });
    expect(result.progress).toHaveLength(1);
    expect(result.progress[0]).toMatchObject({ entry_id: "base", status: "partial", exposure_count: 2 });
    expect(result.counts).toEqual({ mastered: 0, assessed: 1, pack_size: 1 });
  });
});
