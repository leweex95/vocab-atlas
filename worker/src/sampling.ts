export type SamplingMode = "random" | "familiar_cluster" | "semantic_neighbor" | "weak_cluster" | "review";

export interface SamplingEntry {
  id: string;
  cluster_id: string;
  canonical_id?: string;
}

export interface SamplingProgress {
  entry_id: string;
  status: string;
  incorrect_count: number;
  last_seen_at: string | null;
  next_review_at: string | null;
}

export interface TopicHistory {
  cluster_id: string;
  probe_depth: number;
}

export interface TopicScore {
  cluster_id: string;
  score: number;
  probe_depth: number;
}

export interface Selection {
  entry: SamplingEntry;
  effective_mode: SamplingMode;
  fallback_reason: string | null;
}

export function canonicalSamplingProgress(entries: SamplingEntry[], progress: SamplingProgress[]): SamplingProgress[] {
  const aliases = new Map(entries.filter((entry) => entry.canonical_id).map((entry) => [entry.id, entry.canonical_id!]));
  const priority: Record<string, number> = { unassessed: 0, exposed: 1, partial: 2, mastered: 3, needs_practice: 4 };
  const merged = new Map<string, SamplingProgress>();
  for (const record of progress) {
    const entryId = aliases.get(record.entry_id) ?? record.entry_id;
    const previous = merged.get(entryId);
    if (!previous) {
      merged.set(entryId, { ...record, entry_id: entryId });
      continue;
    }
    merged.set(entryId, {
      entry_id: entryId,
      status: (priority[record.status] ?? 0) > (priority[previous.status] ?? 0) ? record.status : previous.status,
      incorrect_count: previous.incorrect_count + record.incorrect_count,
      last_seen_at: [previous.last_seen_at, record.last_seen_at].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
      next_review_at: [previous.next_review_at, record.next_review_at].filter((value): value is string => Boolean(value)).sort()[0] ?? null,
    });
  }
  return [...merged.values()];
}

export function scoreTopics(
  entries: SamplingEntry[],
  progress: SamplingProgress[],
  history: TopicHistory[],
  signalCounts: Record<string, number>,
): TopicScore[] {
  const progressById = new Map(progress.map((record) => [record.entry_id, record]));
  const groups = new Map<string, SamplingEntry[]>();
  for (const entry of entries) {
    const members = groups.get(entry.cluster_id) ?? [];
    members.push(entry);
    groups.set(entry.cluster_id, members);
  }
  return [...groups].flatMap(([clusterId, members]) => {
    if (members.every((entry) => progressById.get(entry.id)?.status === "mastered")) return [];
    let assessed = 0;
    let weak = 0;
    for (const entry of members) {
      const record = progressById.get(entry.id);
      if (record && record.status !== "unassessed" && record.status !== "exposed") assessed += 1;
      if (record && (record.status === "needs_practice" || record.incorrect_count > 0)) weak += 1;
    }
    const coverage = assessed / members.length;
    const weakness = assessed ? weak / assessed : 0;
    const signals = Math.min(1, (signalCounts[clusterId] ?? 0) / members.length);
    const recentPenalty = history.slice(0, 8).reduce(
      (penalty, record, index) => penalty + (record.cluster_id === clusterId ? 1.1 / (index + 1) : 0),
      0,
    );
    const score = Math.max(0.05, 0.5 + 4 * (1 - coverage) + 0.8 * weakness + 0.5 * signals - recentPenalty);
    const visits = history.filter((record) => record.cluster_id === clusterId).length;
    return [{ cluster_id: clusterId, score, probe_depth: Math.min(3, visits + 1) }];
  }).sort((left, right) => right.score - left.score || left.cluster_id.localeCompare(right.cluster_id));
}

export function selectTopic(
  entries: SamplingEntry[],
  progress: SamplingProgress[],
  historyNewestFirst: TopicHistory[],
  signalCounts: Record<string, number>,
  random: number,
): TopicScore | null {
  const ranked = scoreTopics(entries, progress, historyNewestFirst, signalCounts);
  if (!ranked.length) return null;
  const recent = new Set(historyNewestFirst.slice(0, 2).map((record) => record.cluster_id));
  const cooled = ranked.filter((topic) => !recent.has(topic.cluster_id));
  const candidates = cooled.length ? cooled : ranked;
  return weightedChoice(candidates, candidates.map((topic) => topic.score), random);
}

export function topicPrompt(label: string, depth: number, templates: string[]): string {
  const index = Math.min(templates.length - 1, Math.max(0, depth - 1));
  return templates[index].replaceAll("{topic}", label.trim());
}

export function localDate(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export async function selectionFraction(seed: string): Promise<number> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed));
  return new DataView(digest).getUint32(0, false) / 0x1_0000_0000;
}

export function selectEntry(
  entries: SamplingEntry[],
  neighbors: Record<string, string[]>,
  progress: SamplingProgress[],
  mode: SamplingMode,
  now: Date,
  random: number,
): Selection | null {
  const byId = new Map(progress.map((record) => [record.entry_id, record]));
  const unmastered = entries.filter((entry) => byId.get(entry.id)?.status !== "mastered");
  const recentCutoff = now.getTime() - 14 * 24 * 60 * 60 * 1000;
  const eligible = unmastered.filter((entry) => {
    const seen = byId.get(entry.id)?.last_seen_at;
    return !seen || Date.parse(seen) < recentCutoff;
  });
  const pool = eligible.length ? eligible : unmastered;
  const randomChoice = (candidates: SamplingEntry[]): SamplingEntry | undefined => {
    if (!candidates.length) return undefined;
    const stable = [...candidates].sort((left, right) => left.id.localeCompare(right.id));
    return stable[Math.min(stable.length - 1, Math.floor(random * stable.length))];
  };
  const fallback = (reason: string): Selection | null => {
    const entry = randomChoice(pool);
    return entry ? { entry, effective_mode: "random", fallback_reason: reason } : null;
  };
  if (!unmastered.length) return null;

  if (mode === "review") {
    const due = pool.filter((entry) => {
      const record = byId.get(entry.id);
      return record?.next_review_at && Date.parse(record.next_review_at) <= now.getTime();
    });
    const entry = randomChoice(due);
    if (entry) return { entry, effective_mode: mode, fallback_reason: null };
    return fallback("No review items are due; selected an unmastered word.");
  }

  if (mode === "familiar_cluster") {
    const clusters = clusterStats(entries, byId).filter((cluster) => cluster.assessed >= 5);
    if (!clusters.length) return fallback("Familiar-topic sampling needs five assessed entries in a topic.");
    const chosen = weightedChoice(clusters, clusters.map((cluster) => Math.max(0.01, cluster.mastered / cluster.assessed)), random);
    const candidates = pool.filter((entry) => entry.cluster_id === chosen.id);
    const entry = randomChoice(candidates);
    if (entry) return { entry, effective_mode: mode, fallback_reason: null };
    return fallback("No unmastered word is available in a familiar topic.");
  }

  if (mode === "semantic_neighbor") {
    const mastered = entries.filter((entry) => byId.get(entry.id)?.status === "mastered").sort((left, right) => left.id.localeCompare(right.id));
    if (!mastered.length) return fallback("Semantic-neighbor sampling needs a demonstrated mastered word.");
    const weights = new Map<string, number>();
    const poolIds = new Set(pool.map((entry) => entry.id));
    for (const anchor of mastered) {
      (neighbors[anchor.id] ?? []).forEach((entryId, rank) => {
        if (poolIds.has(entryId)) weights.set(entryId, (weights.get(entryId) ?? 0) + 1 / (rank + 1));
      });
    }
    const candidates = pool.filter((entry) => weights.has(entry.id));
    if (!candidates.length) return fallback("No unmastered semantic neighbors are available.");
    const entry = weightedChoice(candidates, candidates.map((candidate) => weights.get(candidate.id) ?? 0), random);
    return { entry, effective_mode: mode, fallback_reason: null };
  }

  if (mode === "weak_cluster") {
    const clusters = clusterStats(entries, byId).filter((cluster) => cluster.assessed > 0);
    if (!clusters.length) return fallback("Weak-topic sampling needs assessed progress.");
    const chosen = [...clusters].sort((left, right) => right.weakness - left.weakness || left.id.localeCompare(right.id))[0];
    const entry = randomChoice(pool.filter((candidate) => candidate.cluster_id === chosen.id));
    if (entry) return { entry, effective_mode: mode, fallback_reason: null };
    return fallback("No unmastered word is available in the weakest topic.");
  }

  const entry = randomChoice(pool);
  return entry ? { entry, effective_mode: mode, fallback_reason: null } : null;
}

function clusterStats(entries: SamplingEntry[], byId: Map<string, SamplingProgress>) {
  const groups = new Map<string, { id: string; assessed: number; mastered: number; weaknesses: number }>();
  for (const entry of entries) {
    const record = byId.get(entry.id);
    if (!record || record.status === "unassessed" || record.status === "exposed") continue;
    const group = groups.get(entry.cluster_id) ?? { id: entry.cluster_id, assessed: 0, mastered: 0, weaknesses: 0 };
    group.assessed += 1;
    group.mastered += Number(record.status === "mastered");
    group.weaknesses += record.incorrect_count + Number(record.status === "needs_practice");
    groups.set(entry.cluster_id, group);
  }
  return [...groups.values()].map((group) => ({
    ...group,
    weakness: group.weaknesses / group.assessed,
  }));
}

function weightedChoice<T>(items: T[], weights: number[], random: number): T {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let position = random * total;
  for (let index = 0; index < items.length; index += 1) {
    position -= weights[index];
    if (position < 0) return items[index];
  }
  return items.at(-1)!;
}
