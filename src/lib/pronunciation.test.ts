import { describe, expect, it } from "vitest";
import {
  applyPronunciations,
  applyPronunciationsDetailed,
  dictionaryAppliedNote,
  exportPronunciationsCsv,
  exportPronunciationsJson,
  mergePronunciationMeta,
  parsePronunciationCsv,
  parsePronunciationImport,
  parsePronunciationJson,
  parsePronunciationSettings,
  pronunciationDiffParts,
  pronunciationSuggestions,
} from "./pronunciation";

const verolane = { term: "Verolane", say_as: "veh-roh-LANE" };

describe("pronunciations", () => {
  it("matches whole terms case insensitively without changing substrings", () =>
    expect(
      applyPronunciations("ACME, Acme! Acmeology.", [{ term: "Acme", say_as: "ack mee" }]),
    ).toBe("ack mee, ack mee! Acmeology."));
  it("prefers longer terms without cascading replacements", () =>
    expect(
      applyPronunciations("New York and York", [
        { term: "York", say_as: "york" },
        { term: "New York", say_as: "York" },
      ]),
    ).toBe("York and york"));
  it("escapes special characters and respects Unicode word boundaries", () =>
    expect(
      applyPronunciations("C++ caféC++ C++!", [{ term: "C++", say_as: "see plus plus" }]),
    ).toBe("see plus plus caféC++ see plus plus!"));
  it("suggests unfamiliar capitalized terms but excludes saved entries", () =>
    expect(
      pronunciationSuggestions("Welcome to Vocalis in Regina", [
        { term: "Vocalis", say_as: "vo cal is" },
      ]),
    ).toEqual(["Regina"]));
  it("preserves punctuation around substitutions", () =>
    expect(applyPronunciations("“Verolane,” she said. (Verolane!)", [verolane])).toBe(
      "“veh-roh-LANE,” she said. (veh-roh-LANE!)",
    ));
  it("honours case-sensitive entries", () => {
    const entries = [{ term: "US", say_as: "yoo-ess", caseSensitive: true }];
    expect(applyPronunciations("Tell us about the US", entries)).toBe("Tell us about the yoo-ess");
  });
  it("skips disabled entries", () =>
    expect(applyPronunciations("Verolane", [{ ...verolane, enabled: false }])).toBe("Verolane"));
  it("never substitutes inside emotion tags, URLs or emails", () =>
    expect(
      applyPronunciations(
        "[Verolane] Visit https://verolane.ca or mail jeff@verolane.ca about Verolane",
        [verolane],
      ),
    ).toBe("[Verolane] Visit https://verolane.ca or mail jeff@verolane.ca about veh-roh-LANE"));
  it("counts substitutions and distinct terms for the applied note", () => {
    const result = applyPronunciationsDetailed("Verolane and Vocalis, then Verolane again", [
      verolane,
      { term: "Vocalis", say_as: "voh-CAL-iss" },
    ]);
    expect(result.count).toBe(3);
    expect(result.terms).toEqual(["Verolane", "Vocalis"]);
    expect(dictionaryAppliedNote(result)).toBe("Dictionary applied: 3 words (Verolane, Vocalis)");
    expect(result.text.length).toBe("veh-roh-LANE and voh-CAL-iss, then veh-roh-LANE again".length);
  });
  it("builds diff parts with replaced spans marked", () => {
    expect(pronunciationDiffParts("Welcome to Verolane!", [verolane])).toEqual([
      { text: "Welcome to ", replaced: false },
      { text: "veh-roh-LANE", replaced: true, term: "Verolane" },
      { text: "!", replaced: false },
    ]);
    expect(pronunciationDiffParts("[calm] Verolane", [verolane])).toEqual([
      { text: "[calm] ", replaced: false },
      { text: "veh-roh-LANE", replaced: true, term: "Verolane" },
    ]);
  });
});

describe("pronunciation settings storage", () => {
  it("parses settings poison-proof", () => {
    expect(parsePronunciationSettings(null)).toEqual({ enabled: true, meta: {} });
    expect(parsePronunciationSettings("junk")).toEqual({ enabled: true, meta: {} });
    expect(
      parsePronunciationSettings({
        enabled: false,
        meta: {
          Verolane: { note: "Company", caseSensitive: true, enabled: false, evil: "<script>" },
          bad: "nope",
          "": { note: "x" },
        },
      }),
    ).toEqual({
      enabled: false,
      meta: { verolane: { note: "Company", caseSensitive: true, enabled: false } },
    });
  });
  it("merges metadata onto table rows by term", () => {
    const settings = parsePronunciationSettings({
      enabled: true,
      meta: { verolane: { note: "Company", enabled: false } },
    });
    expect(mergePronunciationMeta([verolane], settings)).toEqual([
      { ...verolane, note: "Company", enabled: false },
    ]);
  });
});

describe("pronunciation import/export", () => {
  const entries = [
    { term: "Verolane", say_as: "veh-roh-LANE", note: "Company, Inc." },
    { term: "US", say_as: "yoo-ess", caseSensitive: true, enabled: false },
  ];
  it("round-trips JSON", () => {
    const parsed = parsePronunciationJson(exportPronunciationsJson(entries));
    expect(parsed.entries).toEqual(entries);
    expect(parsed.skipped).toBe(0);
  });
  it("round-trips CSV including quoted commas", () => {
    const parsed = parsePronunciationCsv(exportPronunciationsCsv(entries));
    expect(parsed.entries).toEqual(entries);
    expect(parsed.skipped).toBe(0);
  });
  it("accepts headerless CSV and dedupes/skips junk", () => {
    const parsed = parsePronunciationImport(
      "Verolane,veh-roh-LANE\nverolane,duplicate\n,missing term\nVocalis,voh-CAL-iss",
      "dict.csv",
    );
    expect(parsed.entries.map((e) => e.term)).toEqual(["Verolane", "Vocalis"]);
    expect(parsed.skipped).toBe(2);
  });
  it("rejects malformed imports plainly", () => {
    expect(() => parsePronunciationJson('{"nope":1}')).toThrow(/list of entries/);
    expect(() => parsePronunciationCsv("")).toThrow(/empty/);
  });
});
