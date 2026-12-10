import { describe, expect, it } from "vitest";
import { matchedPronunciations, timingReview } from "./dub";

describe("timingReview", () => {
  it("fits within 8%", () => expect(timingReview(10, 10.7)?.fit).toBe("fits"));
  it("flags long and short dubs", () => {
    expect(timingReview(10, 12)).toEqual({ fit: "long", diff: 2, percent: 120 });
    expect(timingReview(10, 8)?.fit).toBe("short");
  });
  it("ignores missing durations", () => expect(timingReview(0, 5)).toBeNull());
});

describe("matchedPronunciations", () => {
  const dict = [{ term: "Vocalis", say_as: "voh-KAL-iss" }, { term: "SQL", say_as: "sequel" }, { term: "Regina", say_as: "reh-JY-nah" }];
  it("finds whole-word terms in order, case-insensitive", () =>
    expect(matchedPronunciations("Bienvenue à regina avec Vocalis", dict).map((d) => d.term)).toEqual(["Regina", "Vocalis"]));
  it("skips partial words", () => expect(matchedPronunciations("MySQLite", dict)).toEqual([]));
});
