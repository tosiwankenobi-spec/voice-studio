import { describe, expect, it } from "vitest";
import {
  compareOutcome,
  EMPTY_VOICE_FAVS,
  estimateCompare,
  isFavourite,
  MAX_FAVOURITES,
  MAX_RECENTS,
  parseVoiceFavs,
  recordRecent,
  toggleFavourite,
  voiceKindOf,
  type VoiceRef,
} from "./voice-favs";

const kore: VoiceRef = { sel: "Kore", name: "Kore", kind: "stock" };
const puck: VoiceRef = { sel: "Puck", name: "Puck", kind: "stock" };
const premium: VoiceRef = { sel: "eleven:AbCdEfGh1234", name: "Adam", kind: "premium" };
const copied: VoiceRef = { sel: "saved:12345678-abcd", name: "My voice", kind: "copied" };

describe("voiceKindOf", () => {
  it("derives kind from the selection string", () => {
    expect(voiceKindOf("Kore")).toBe("stock");
    expect(voiceKindOf("eleven:AbCdEfGh1234")).toBe("premium");
    expect(voiceKindOf("saved:12345678-abcd")).toBe("copied");
  });
});

describe("parseVoiceFavs (poison-proof)", () => {
  it("returns empty for junk", () => {
    expect(parseVoiceFavs(null)).toEqual(EMPTY_VOICE_FAVS);
    expect(parseVoiceFavs("x")).toEqual(EMPTY_VOICE_FAVS);
    expect(parseVoiceFavs({ favourites: "nope", recents: 42 })).toEqual(EMPTY_VOICE_FAVS);
  });
  it("drops malformed entries, dedupes, derives kind, caps lists", () => {
    const parsed = parseVoiceFavs({
      favourites: [
        kore,
        kore,
        { sel: "eleven:bad id!", name: "Evil" },
        { sel: "Puck", name: "" },
        { sel: "eleven:AbCdEfGh1234", name: "Adam", kind: "stock" },
        null,
        7,
      ],
      recents: Array.from({ length: 20 }, (_, i) => ({
        sel: `eleven:Voice${String(i).padStart(6, "0")}xx`,
        name: `V${i}`,
      })),
    });
    expect(parsed.favourites).toEqual([kore, premium]);
    expect(parsed.recents).toHaveLength(MAX_RECENTS);
  });
});

describe("toggleFavourite", () => {
  it("adds newest first, removes on second toggle, dedupes", () => {
    let s = toggleFavourite(EMPTY_VOICE_FAVS, kore);
    s = toggleFavourite(s, premium);
    expect(s.favourites.map((f) => f.sel)).toEqual([premium.sel, kore.sel]);
    expect(isFavourite(s, kore.sel)).toBe(true);
    s = toggleFavourite(s, kore);
    expect(s.favourites).toEqual([premium]);
  });
  it("caps at MAX_FAVOURITES dropping the oldest", () => {
    let s = EMPTY_VOICE_FAVS;
    for (let i = 0; i < MAX_FAVOURITES + 3; i++)
      s = toggleFavourite(s, {
        sel: `eleven:Voice${String(i).padStart(6, "0")}xx`,
        name: `V${i}`,
        kind: "premium",
      });
    expect(s.favourites).toHaveLength(MAX_FAVOURITES);
    expect(s.favourites[0]?.name).toBe(`V${MAX_FAVOURITES + 2}`);
  });
  it("ignores malformed refs", () => {
    expect(toggleFavourite(EMPTY_VOICE_FAVS, { sel: "x", name: "", kind: "stock" })).toEqual(
      EMPTY_VOICE_FAVS,
    );
  });
});

describe("recordRecent", () => {
  it("most-recent-first, deduped, capped", () => {
    let s = recordRecent(EMPTY_VOICE_FAVS, kore);
    s = recordRecent(s, puck);
    s = recordRecent(s, kore);
    expect(s.recents.map((r) => r.sel)).toEqual([kore.sel, puck.sel]);
    for (let i = 0; i < 12; i++)
      s = recordRecent(s, {
        sel: `eleven:Voice${String(i).padStart(6, "0")}xx`,
        name: `V${i}`,
        kind: "premium",
      });
    expect(s.recents).toHaveLength(MAX_RECENTS);
    expect(s.recents[0]?.name).toBe("V11");
  });
});

describe("estimateCompare", () => {
  it("stock + premium: exact per-side rounding, premium chars counted", () => {
    const text = "a".repeat(1500);
    const est = estimateCompare(text, kore, premium);
    expect(est.spokenChars).toBe(1500);
    expect(est.aCredits).toBe(6); // ceil(1500/1000*4)
    expect(est.bCredits).toBe(18); // ceil(1500/1000*12)
    expect(est.totalCredits).toBe(24);
    expect(est.premiumChars).toBe(1500);
  });
  it("emotion tags are never charged", () => {
    const est = estimateCompare("[whispers] Hello there. [long pause] Bye now.", kore, puck);
    expect(est.spokenChars).toBe("Hello there. Bye now.".length);
    expect(est.totalCredits).toBe(2);
    expect(est.premiumChars).toBe(0);
  });
  it("copied voice prices as premium; style counts for stock only", () => {
    const est = estimateCompare("a".repeat(900), kore, copied, "Say warmly");
    expect(est.aCredits).toBe(4); // 900 + style prefix still ≤1000 chars, at 4cr/1,000
    expect(est.bCredits).toBe(11);
    expect(est.premiumChars).toBe(900);
  });
  it("empty text costs nothing", () => {
    expect(estimateCompare("", kore, premium).totalCredits).toBe(0);
  });
});

describe("compareOutcome", () => {
  it("both ok", () => {
    const o = compareOutcome({ status: "ok", credits: 1 }, { status: "ok", credits: 3 });
    expect(o).toMatchObject({ chargedCredits: 4, succeeded: 2, failed: 0 });
  });
  it("partial failure after reserve still counts the attempt", () => {
    const o = compareOutcome(
      { status: "ok", credits: 1 },
      { status: "failed", credits: 3, error: "Provider timed out" },
    );
    expect(o.succeeded).toBe(1);
    expect(o.chargedCredits).toBe(4);
    expect(o.summary).toContain("One voice generated, one failed");
  });
  it("blocked before reserve does not charge", () => {
    const o = compareOutcome(
      { status: "failed", credits: 1, error: "Not enough credits left" },
      { status: "failed", credits: 3, error: "Premium voices are capped at 5,000" },
    );
    expect(o.chargedCredits).toBe(0);
    expect(o.summary).toContain("Both voices failed");
  });
});
