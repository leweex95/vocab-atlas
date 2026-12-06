import { describe, expect, it } from "vitest";
import { voiceForLocale } from "../src/daily";
import { acknowledgeLocalDaily, localDaily, localDate, localProgress, localTimezone, saveLocalTimezone } from "../src/localStore";
import type { LanguagePack } from "../src/types";

describe("pronunciation voice selection", () => {
  it("uses only an exact locale match instead of mislabeling a fallback voice", () => {
    const voices = [{ lang: "en-US" }, { lang: "en-GB" }];
    expect(voiceForLocale("en-GB", voices)).toBe(voices[1]);
    expect(voiceForLocale("en-AU", voices)).toBeUndefined();
  });
});

describe("local daily card", () => {
  it("keeps the card stable and records one exposure only after acknowledgement", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } } as unknown as Storage;
    const pack = { manifest: { language_id: "en" }, entries: [{ id: "en:one" }, { id: "en:two" }] } as LanguagePack;
    const date = localDate(new Date("2026-03-29T22:30:00Z"));
    expect(date).toBe("2026-03-30");
    const card = localDaily(pack, storage, date);
    expect(localDaily(pack, storage, date).entry.id).toBe(card.entry.id);
    expect(localProgress(pack, storage).progress).toHaveLength(0);
    acknowledgeLocalDaily(storage, "en", date, card.entry.id, new Date("2026-03-30T00:00:00Z"));
    acknowledgeLocalDaily(storage, "en", date, card.entry.id, new Date("2026-03-30T01:00:00Z"));
    expect(localProgress(pack, storage).progress[0]).toMatchObject({ entry_id: card.entry.id, status: "exposed", exposure_count: 1 });
    expect(localProgress(pack, storage).counts.assessed).toBe(0);
    saveLocalTimezone(storage, "en", "America/New_York");
    expect(localTimezone(storage, "en")).toBe("America/New_York");
    expect(() => saveLocalTimezone(storage, "en", "not/a/timezone")).toThrow("Invalid IANA time zone");
    expect(localProgress(pack, storage).progress[0].exposure_count).toBe(1);
  });
});
