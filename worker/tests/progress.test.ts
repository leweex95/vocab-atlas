import { describe, expect, it } from "vitest";
import { persistSessionAssessment, reduceEvidence, type EvidenceEvent } from "../src/progress";

function event(id: string, values: Partial<EvidenceEvent> = {}): EvidenceEvent {
  return {
    id,
    entry_id: "en:one",
    sense_id: null,
    session_id: null,
    kind: "receptive",
    outcome: "correct",
    independent: false,
    created_at: `2026-01-0${id}:12:00:00.000Z`,
    ...values,
  };
}

describe("evidence reducer", () => {
  it("does not infer ignorance from no evidence and maps viewing to exposed", () => {
    expect(reduceEvidence([]).status).toBe("unassessed");
    expect(reduceEvidence([event("1", { kind: "exposure", outcome: "viewed" })]).status).toBe("exposed");
  });

  it("requires independent active use in distinct sessions on different days for mastery", () => {
    const first = event("1", { kind: "spontaneous_active", independent: true, session_id: "s1" });
    const sameDay = event("2", { kind: "spontaneous_active", independent: true, session_id: "s2", created_at: "2026-01-01T14:00:00.000Z" });
    const differentDay = event("3", { kind: "spontaneous_active", independent: true, session_id: "s2", created_at: "2026-01-02T14:00:00.000Z" });
    expect(reduceEvidence([first]).status).toBe("partial");
    expect(reduceEvidence([first, sameDay]).status).toBe("partial");
    expect(reduceEvidence([first, differentDay]).status).toBe("mastered");
  });

  it("keeps independent written evidence separate from speech mastery", () => {
    const written = [
      event("1", { kind: "spontaneous_active", independent: true, modality: "text", session_id: "text-1" }),
      event("2", { kind: "spontaneous_active", independent: true, modality: "text", session_id: "text-2", created_at: "2026-01-02T12:00:00.000Z" }),
    ];
    expect(reduceEvidence(written).status).toBe("partial");
  });

  it("marks confirmed failure red and requires mastery to be re-earned afterward", () => {
    const history = [
      event("1", { kind: "spontaneous_active", independent: true, session_id: "s1" }),
      event("2", { kind: "spontaneous_active", independent: true, session_id: "s2", created_at: "2026-01-02T12:00:00.000Z" }),
      event("3", { outcome: "incorrect", created_at: "2026-01-03T12:00:00.000Z" }),
    ];
    expect(reduceEvidence(history).status).toBe("needs_practice");
    expect(reduceEvidence([...history, event("4", { kind: "spontaneous_active", independent: true, session_id: "s3", created_at: "2026-01-04T12:00:00.000Z" })]).status).toBe("partial");
  });
});

describe("adaptive probe signals", () => {
  it("stores omitted targets separately from confirmed evidence and progress", async () => {
    const queries: string[] = [];
    const database = {
      prepare(sql: string) {
        const statement = { sql, bind: () => statement };
        return statement;
      },
      async batch(statements: Array<{ sql: string }>) {
        queries.push(...statements.map((statement) => statement.sql));
        return [];
      },
    } as unknown as D1Database;

    await persistSessionAssessment(database, "user", "en", "session", "submission-key", "{}", "2026-04-01T00:00:00.000Z", [], {
      clusterId: "c01",
      notDemonstratedEntryIds: ["en:one", "en:two"],
    });

    expect(queries.filter((query) => query.includes("INSERT INTO probe_signals"))).toHaveLength(2);
    expect(queries.some((query) => query.includes("INSERT INTO evidence"))).toBe(false);
    expect(queries.some((query) => query.includes("INSERT INTO progress"))).toBe(false);
  });
});
