import { describe, expect, it } from "vitest";
import { b2AndBelowUnmastered, entryPosition, filterEntries, normalizeSearch } from "../src/map";
import type { PackEntry, ProgressStatus } from "../src/types";

const entries = [
  { id: "x:1", lemma: "café", cluster_id: "c1", cefr_level: "A1" as const },
  { id: "x:2", lemma: "cafeteria", cluster_id: "c2", cefr_level: "A2" as const },
  { id: "x:3", lemma: "ლუმა", cluster_id: "c1", cefr_level: "B1" as const },
].map((entry) => ({ ...entry, frequency_rank: null, forms: [], senses: [], pronunciations: [], x: 0.5, y: 0.5 })) as PackEntry[];
const statuses = new Map<string, ProgressStatus>([["x:1", "mastered"], ["x:2", "partial"]]);

describe("map filtering", () => {
  it("searches normalized Unicode without removing diacritics", () => {
    expect(normalizeSearch("cafe\u0301")).toBe("café");
    expect(filterEntries(entries, "CAFÉ", "all", "all", statuses).map((entry) => entry.id)).toEqual(["x:1"]);
    expect(filterEntries(entries, "ლუმა", "all", "all", statuses).map((entry) => entry.id)).toEqual(["x:3"]);
  });

  it("combines cluster and sparse progress filters, treating missing state as unassessed", () => {
    expect(filterEntries(entries, "", "mastered", "c1", statuses).map((entry) => entry.id)).toEqual(["x:1"]);
    expect(filterEntries(entries, "", "unassessed", "c1", statuses).map((entry) => entry.id)).toEqual(["x:3"]);
  });

  it("finds a base entry by an exact inflected form", () => {
    const word = { ...entries[0], lemma: "run", forms: ["running"] };
    expect(filterEntries([word], "running", "all", "all", new Map()).map((entry) => entry.lemma)).toEqual(["run"]);
  });

  it("never returns unclassified words and counts unmastered B2-and-below entries", () => {
    const words = [
      { ...entries[0], cefr_level: "A1" as const },
      { ...entries[1], cefr_level: "C1" as const },
      { ...entries[2], cefr_level: "B2" as const },
      { ...entries[2], id: "x:4", cefr_level: null },
    ];
    const shown = filterEntries(words, "", "all", "all", statuses, new Set(["A1", "B2", "unclassified"]));
    expect(shown.map((entry) => entry.id)).toEqual(["x:1", "x:3"]);
    expect(filterEntries(words, "", "all", "all", statuses).map((entry) => entry.id)).toEqual(["x:1", "x:2", "x:3"]);
    expect(b2AndBelowUnmastered(shown, statuses)).toBe(1);
  });
});

describe("embedding positions", () => {
  it("uses stored projection coordinates regardless of cluster membership", () => {
    expect(entryPosition({ ...entries[0], x: 0.2, y: 0.7, cluster_id: "c1" })).toEqual([0.2, 0.7]);
    expect(entryPosition({ ...entries[0], x: 0.2, y: 0.7, cluster_id: "c2" })).toEqual([0.2, 0.7]);
  });
});
