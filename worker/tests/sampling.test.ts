import { describe, expect, it } from "vitest";
import { canonicalSamplingProgress, localDate, scoreTopics, selectEntry, selectTopic, topicPrompt, type SamplingEntry, type SamplingProgress } from "../src/sampling";

const entries: SamplingEntry[] = Array.from({ length: 12 }, (_, index) => ({
  id: `en:${index}`,
  cluster_id: index < 6 ? "c1" : "c2",
}));

function progress(entryId: string, values: Partial<SamplingProgress> = {}): SamplingProgress {
  return { entry_id: entryId, status: "partial", incorrect_count: 0, last_seen_at: null, next_review_at: null, ...values };
}

describe("daily selection", () => {
  const now = new Date("2026-03-29T22:30:00.000Z");

  it("retains alias progress when choosing among base words", () => {
    const words = [{ id: "base", cluster_id: "c" }, { id: "alias", cluster_id: "c", canonical_id: "base" }, { id: "other", cluster_id: "c" }];
    const records = canonicalSamplingProgress(words, [progress("alias", { status: "mastered" })]);
    expect(records[0].entry_id).toBe("base");
    expect(selectEntry(words.filter((word) => !word.canonical_id), {}, records, "random", now, 0)?.entry.id).toBe("other");
  });

  it("uses the configured local date across timezone rollover", () => {
    expect(localDate(now, "Europe/Budapest")).toBe("2026-03-30");
  });

  it("selects the same random candidate for a stable seed fraction and excludes mastered entries", () => {
    const result = selectEntry(entries, {}, [progress("en:0", { status: "mastered" })], "random", now, 0);
    expect(result?.entry.id).toBe("en:1");
    expect(selectEntry(entries, {}, [progress("en:0", { status: "mastered" })], "random", now, 0)?.entry.id).toBe(result?.entry.id);
  });

  it("falls back from familiar topics until a cluster has five assessed entries", () => {
    const empty = selectEntry(entries, {}, [], "familiar_cluster", now, 0.4);
    expect(empty?.effective_mode).toBe("random");
    expect(empty?.fallback_reason).toMatch(/five assessed/);
    const familiar = selectEntry(entries, {}, entries.slice(0, 5).map((entry) => progress(entry.id, { status: "mastered" })), "familiar_cluster", now, 0.5);
    expect(familiar?.effective_mode).toBe("familiar_cluster");
    expect(familiar?.entry.cluster_id).toBe("c1");
  });

  it("samples a semantic neighbor of demonstrated mastery", () => {
    const result = selectEntry(entries, { "en:0": ["en:8", "en:9"] }, [progress("en:0", { status: "mastered" })], "semantic_neighbor", now, 0.9);
    expect(result?.effective_mode).toBe("semantic_neighbor");
    expect(["en:8", "en:9"]).toContain(result?.entry.id);
  });

  it("prioritizes the topic with the highest confirmed weakness rate", () => {
    const records = [
      progress("en:0", { status: "needs_practice", incorrect_count: 2 }),
      ...entries.slice(1, 5).map((entry) => progress(entry.id)),
      ...entries.slice(6, 11).map((entry) => progress(entry.id)),
    ];
    const result = selectEntry(entries, {}, records, "weak_cluster", now, 0.2);
    expect(result?.effective_mode).toBe("weak_cluster");
    expect(result?.entry.cluster_id).toBe("c1");
  });

  it("selects the due review item or falls back to random", () => {
    const due = progress("en:2", { next_review_at: "2026-03-29T00:00:00.000Z" });
    expect(selectEntry(entries, {}, [due], "review", now, 0.7)?.entry.id).toBe("en:2");
    expect(selectEntry(entries, {}, [], "review", now, 0.7)?.effective_mode).toBe("random");
  });

  it("returns no card when every entry is mastered", () => {
    const allMastered = entries.map((entry) => progress(entry.id, { status: "mastered" }));
    expect(selectEntry(entries, {}, allMastered, "random", now, 0.5)).toBeNull();
  });
});

describe("adaptive topic selection", () => {
  const topicEntries: SamplingEntry[] = [
    { id: "a1", cluster_id: "a" },
    { id: "a2", cluster_id: "a" },
    { id: "b1", cluster_id: "b" },
    { id: "b2", cluster_id: "b" },
    { id: "c1", cluster_id: "c" },
  ];

  it("prioritizes unexplored and weak topics, with non-demonstration as a smaller signal", () => {
    const records = [
      progress("a1", { status: "mastered" }),
      progress("a2", { status: "partial" }),
      progress("b1", { status: "needs_practice", incorrect_count: 2 }),
      progress("b2", { status: "partial" }),
    ];
    const scores = scoreTopics(topicEntries, records, [], {});
    expect(scores[0].cluster_id).toBe("c");
    expect(scores.find((topic) => topic.cluster_id === "b")!.score)
      .toBeGreaterThan(scores.find((topic) => topic.cluster_id === "a")!.score);
    expect(scoreTopics(topicEntries, records, [], { a: 2 }).find((topic) => topic.cluster_id === "a")!.score)
      .toBeGreaterThan(scores.find((topic) => topic.cluster_id === "a")!.score);
  });

  it("rotates away from the last two topics and deepens probes on later visits", () => {
    const history = [
      { cluster_id: "a", probe_depth: 1 },
      { cluster_id: "b", probe_depth: 2 },
    ];
    expect(selectTopic(topicEntries, [], history, {}, 0)?.cluster_id).toBe("c");
    expect(scoreTopics(topicEntries, [], [{ cluster_id: "c", probe_depth: 1 }], {})
      .find((topic) => topic.cluster_id === "c")?.probe_depth).toBe(2);
    expect(scoreTopics(topicEntries, [], [
      { cluster_id: "c", probe_depth: 2 },
      { cluster_id: "c", probe_depth: 1 },
      { cluster_id: "c", probe_depth: 1 },
    ], {}).find((topic) => topic.cluster_id === "c")?.probe_depth).toBe(3);
  });

  it("moves prompts from broad experience to specific steps and concrete detail", () => {
    const templates = ["Tell me about an experience with {topic}.", "Describe the steps or tools in {topic}.", "Explain what can go wrong with {topic}."];
    const broad = topicPrompt("health · care", 1, templates);
    const specific = topicPrompt("health · care", 2, templates);
    const concrete = topicPrompt("health · care", 3, templates);
    expect(broad).toContain("experience");
    expect(specific).toContain("steps or tools");
    expect(concrete).toContain("what can go wrong");
    expect(new Set([broad, specific, concrete]).size).toBe(3);
    expect(topicPrompt("ლუმა", 3, ["ლუმა? ", "{topic}!"])).toBe("ლუმა!");
  });
});
