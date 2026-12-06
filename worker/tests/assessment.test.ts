import { describe, expect, it } from "vitest";
import { assessWithProvider, candidateEntries, generatePracticeQuestion, validateObservations, type AssessmentEntry } from "../src/assessment";
import { FakeProviders } from "../src/providers";

const entries: AssessmentEntry[] = [
  { id: "en:1", lemma: "allocate", forms: ["allocated", "allocating"], senses: [{ id: "s1", definition: "assign" }] },
  { id: "qaa:1", lemma: "ლუმა", forms: ["ლუმას"], senses: [{ id: "s1", definition: "fictional" }] },
];

describe("assessment resolution and validation", () => {
  it("generates a budgeted question without leaking hidden targets", async () => {
    const fake = new FakeProviders([{ question: "How did your project change over time?" }, { question: "How did you allocate time?" }]);
    let reservations = 0;
    const reserve = async () => { reservations += 1; return true; };
    await expect(generatePracticeQuestion(fake.generateStructured.bind(fake), reserve, "planning", 1, entries.slice(0, 1), "en"))
      .resolves.toBe("How did your project change over time?");
    await expect(generatePracticeQuestion(fake.generateStructured.bind(fake), reserve, "planning", 2, entries.slice(0, 1), "en"))
      .resolves.toBeNull();
    expect(reservations).toBe(2);
    await expect(generatePracticeQuestion(fake.generateStructured.bind(fake), async () => false, "planning", 1, [], "en")).resolves.toBeNull();
  });
  it("resolves lemma and pack-provided forms across scripts", () => {
    expect(candidateEntries("We allocated time.", entries, "en").map((entry) => entry.id)).toEqual(["en:1"]);
    expect(candidateEntries("ლუმას", entries, "qaa").map((entry) => entry.id)).toEqual(["qaa:1"]);
  });

  it("requires exact transcript quotes and known candidate and sense IDs", () => {
    const input = { observations: [
      { entry_id: "en:1", sense_id: "s1", quote: "allocated", outcome: "correct", kind: "spontaneous_active", reason: "fits" },
      { entry_id: "en:1", sense_id: "fake", quote: "allocate", outcome: "correct", kind: "spontaneous_active", reason: "bad" },
      { entry_id: "en:1", sense_id: "s1", quote: "invented quote", outcome: "correct", kind: "spontaneous_active", reason: "bad" },
    ] };
    const result = validateObservations(input.observations, "We allocated time.", "Describe a plan.", entries.slice(0, 1), "We allocated time.", "speech");
    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].independent).toBe(true);
    expect(result.rejected).toBe(2);
  });

  it("keeps edited speech non-independent and tags written evidence separately", () => {
    const output = [{ entry_id: "en:1", sense_id: "s1", quote: "allocated", outcome: "correct", kind: "spontaneous_active" }];
    const speech = validateObservations(output, "We allocated time.", "Describe a plan.", entries.slice(0, 1), "We planned time.", "speech");
    const written = validateObservations(output, "We allocated time.", "Describe a plan.", entries.slice(0, 1), undefined, "text");
    expect(speech.observations[0].independent).toBe(false);
    expect(speech.observations[0].modality).toBe("speech");
    expect(written.observations[0].independent).toBe(true);
    expect(written.observations[0].modality).toBe("text");
  });

  it("rejects prompt leakage and malformed provider output", () => {
    const output = [{ entry_id: "en:1", sense_id: "s1", quote: "exact prompt", outcome: "correct", kind: "spontaneous_active" }];
    expect(validateObservations(output, "We repeated the exact prompt.", "Repeat this exact prompt.", entries.slice(0, 1), undefined, "text").observations).toEqual([]);
    expect(validateObservations({ invalid: true }, "text", "prompt", entries, undefined, "text").observations).toEqual([]);
  });

  it("runs fake structured observations through the same correct, incorrect, uncertain, and retry flow", async () => {
    const fake = new FakeProviders([
      { invalid: true },
      { observations: [
        { entry_id: "en:1", sense_id: "s1", quote: "allocated", outcome: "correct", kind: "spontaneous_active", reason: "fits use" },
        { entry_id: "en:1", sense_id: "s1", quote: "allocate", outcome: "incorrect", kind: "cued_active", reason: "misused" },
        { entry_id: "en:1", sense_id: null, quote: "allocated", outcome: "uncertain", kind: "receptive", reason: "unclear" },
      ] },
    ]);
    let reservations = 0;
    const result = await assessWithProvider(
      fake.generateStructured.bind(fake),
      async () => { reservations += 1; return true; },
      "Assess evidence only.",
      JSON.stringify({ transcript: "We allocated time to allocate tasks." }),
      {},
      "We allocated time to allocate tasks.",
      "Describe a plan.",
      entries.slice(0, 1),
      undefined,
      "text",
    );
    expect(reservations).toBe(2);
    expect(result.rejected).toBe(0);
    expect(result.observations.map((observation) => observation.outcome)).toEqual(["correct", "incorrect", "uncertain"]);
  });
});
