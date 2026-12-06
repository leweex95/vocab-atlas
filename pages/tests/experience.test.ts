import { describe, expect, it } from "vitest";
import { darkTheme, practiceShortcut, recentWords, themePreference } from "../src/experience";
import { detectedWords, prepareWordDetection } from "../src/localPractice";
import { speechRate, voiceForLocale } from "../src/speech";
import type { PackEntry, ProgressStatus } from "../src/types";

describe("theme preference", () => {
  it("defaults to dark and respects explicit light/system choices", () => {
    expect(themePreference(null)).toBe("dark");
    expect(themePreference("unknown")).toBe("dark");
    expect(darkTheme("dark", false)).toBe(true);
    expect(darkTheme("light", true)).toBe(false);
    expect(darkTheme("system", true)).toBe(true);
    expect(darkTheme("system", false)).toBe(false);
  });
});

describe("practice shortcuts", () => {
  const space = { key: " ", code: "Space", repeat: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, defaultPrevented: false };
  it("toggles recording and advances only when next is ready", () => {
    expect(practiceShortcut(space, false, true, false)).toBe("record");
    expect(practiceShortcut(space, false, false, false)).toBeUndefined();
    expect(practiceShortcut({ ...space, key: "Enter", code: "Enter" }, false, false, true)).toBe("next");
    expect(practiceShortcut({ ...space, key: "Enter", code: "Enter" }, false, true, false)).toBeUndefined();
  });
  it("preserves editing, composition, modifiers and key-repeat", () => {
    expect(practiceShortcut(space, true, true, true)).toBeUndefined();
    for (const flag of ["repeat", "altKey", "ctrlKey", "metaKey", "shiftKey", "isComposing", "defaultPrevented"] as const) {
      expect(practiceShortcut({ ...space, [flag]: true }, false, true, true)).toBeUndefined();
    }
  });
});

describe("recent word overlay", () => {
  it("distinguishes detection from correct assessment and newly mastered words", () => {
    const before = new Map<string, ProgressStatus>([["old", "mastered"], ["new", "partial"]]);
    const after = new Map<string, ProgressStatus>([["old", "mastered"], ["new", "mastered"], ["partial", "partial"]]);
    const recent = recentWords({ detected: ["guess", "alias"], assessed: ["old", "alias", "partial"] }, before, after, { alias: "new" });
    expect(Object.fromEntries(recent)).toEqual({ guess: "detected", new: "mastered", old: "assessed", partial: "assessed" });
    expect(recentWords({ detected: ["guess"] }, before, after).get("guess")).toBe("detected");
  });
  it("clears recent highlights on the next answer", () => {
    expect(recentWords({ detected: [] }, new Map(), new Map()).size).toBe(0);
  });
});

describe("indexed transcript matching", () => {
  it("reuses the index and matches whole Russian inflected words", () => {
    const entries = [{ id: "ru:1", lemma: "книга", forms: ["книги", "книгу"] }, { id: "ru:2", lemma: "мир", forms: [] }] as PackEntry[];
    expect(prepareWordDetection(entries, "ru-RU")).toBe(prepareWordDetection(entries, "ru-RU"));
    expect(detectedWords("Читаю КНИГУ, мирный день.", entries, "ru-RU").map(e => e.id)).toEqual(["ru:1"]);
  });
});

describe("natural voice selection", () => {
  const voices = [{ lang: "ru-RU", name: "Basic", voiceURI: "basic" }, { lang: "ru-RU", name: "Natural neural", voiceURI: "neural" }, { lang: "en-US", name: "Natural", voiceURI: "en" }];
  it("prefers natural voices and respects explicit exact-locale overrides", () => {
    expect(voiceForLocale("ru-RU", voices)?.voiceURI).toBe("neural");
    expect(voiceForLocale("ru-RU", voices, "basic")?.voiceURI).toBe("basic");
    expect(voiceForLocale("ru-RU", voices, "en")?.voiceURI).toBe("neural");
    expect(voiceForLocale("en-GB", voices)).toBeUndefined();
  });
  it("bounds speed settings", () => {
    expect(speechRate(null)).toBe(0.95);
    expect(speechRate("0.85")).toBe(0.85);
    expect(speechRate("99")).toBe(0.95);
    expect(speechRate("bad")).toBe(0.95);
  });
});
