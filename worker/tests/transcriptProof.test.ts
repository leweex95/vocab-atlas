import { describe, expect, it } from "vitest";
import { createTranscriptProof, verifyTranscriptProof } from "../src/transcriptProof";

const secret = "test-transcript-signing-secret-with-at-least-32-characters";

describe("signed transcript proof", () => {
  it("binds original STT text to its user and practice session", async () => {
    const proof = await createTranscriptProof(secret, "user-1", "session-1", "We allocated time.", 100_000);
    expect(await verifyTranscriptProof(secret, proof ?? undefined, "user-1", "session-1", 101_000)).toBe("We allocated time.");
    expect(await verifyTranscriptProof(secret, proof ?? undefined, "user-2", "session-1", 101_000)).toBeNull();
    expect(await verifyTranscriptProof(secret, proof ?? undefined, "user-1", "session-2", 101_000)).toBeNull();
  });

  it("rejects tampered, expired, missing, or unconfigured proofs", async () => {
    const proof = await createTranscriptProof(secret, "user-1", "session-1", "text", 100_000);
    expect(await verifyTranscriptProof(secret, `${proof}x`, "user-1", "session-1", 101_000)).toBeNull();
    expect(await verifyTranscriptProof(secret, proof ?? undefined, "user-1", "session-1", 700_000)).toBeNull();
    expect(await createTranscriptProof("short", "user-1", "session-1", "text")).toBeNull();
  });
});
