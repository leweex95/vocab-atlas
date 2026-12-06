import { describe, expect, it } from "vitest";
import { canSubmitTranscript } from "../src/practice";
import type { PracticeSession } from "../src/api";
import { detectedWords } from "../src/localPractice";
import type { PackEntry } from "../src/types";

const session: PracticeSession = { session_id: "session-1", prompt: "Describe a decision." };

describe("practice submission guard", () => {
  it("requires a session, explicit consent, and non-empty transcript", () => {
    expect(canSubmitTranscript(" response ", session, true)).toBe(true);
    expect(canSubmitTranscript(" response ", session, false)).toBe(false);
    expect(canSubmitTranscript("   ", session, true)).toBe(false);
    expect(canSubmitTranscript(" response ", undefined, true)).toBe(false);
  });
});

describe("unassessed word detection", () => {
  const entries = [
    { id: "1", lemma: "café", forms: ["cafés"] },
    { id: "2", lemma: "cat", forms: [] },
    { id: "3", lemma: "take off", forms: [] },
  ] as PackEntry[];

  it("matches whole Unicode words and multiword forms, not substrings", () => {
    expect(detectedWords("CAFÉS and a catalog take off", entries, "en").map((entry) => entry.id)).toEqual(["1", "3"]);
  });
});
