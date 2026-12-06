import { describe, expect, it } from "vitest";
import { FakeProviders } from "../src/providers";
import { translateEntry } from "../src/translation";
import type { PackRecord } from "../src/packs";

const entry = { id: "qaa:one", lemma: "synthetic", senses: [{ id: "s1", pos: "noun", definition: "a fictional test item" }] } as PackRecord;

describe("sense translations", () => {
  it("returns valid translations for known senses", async () => {
    const fake = new FakeProviders({ translations: [{ sense_id: "s1", translations: ["teszt"] }] });
    await expect(translateEntry(fake.generateStructured.bind(fake), entry, "qaa", "hu"))
      .resolves.toEqual([{ sense_id: "s1", translations: ["teszt"] }]);
  });

  it("rejects unknown sense IDs and malformed values", async () => {
    const fake = new FakeProviders({ translations: [{ sense_id: "other", translations: ["teszt"] }] });
    await expect(translateEntry(fake.generateStructured.bind(fake), entry, "qaa", "hu")).resolves.toBeNull();
  });
});