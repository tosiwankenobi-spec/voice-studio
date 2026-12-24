import { describe, expect, it } from "vitest";
import { AI_TOOLS, SEEDED_SKILLS, atMatches, contextItems, improveSuggestions, parseSkills, slashMatches, toolAvailability } from "./vera-coeditor";

describe("vera co-editor", () => {
  it("seeded skills + slash filter", () => {
    expect(SEEDED_SKILLS).toHaveLength(5);
    expect(slashMatches("/chap", SEEDED_SKILLS)[0]?.id).toBe("chapters");
    expect(slashMatches("hello", SEEDED_SKILLS)).toEqual([]);
  });
  it("parseSkills is poison-proof", () => {
    expect(parseSkills("junk")).toEqual([]);
    expect(parseSkills(JSON.stringify([{ id: "a", name: "A", prompt: "p" }, 3]))).toHaveLength(1);
  });
  it("improve scan is local and priced", () => {
    const s = improveSuggestions("Um, welcome to the show. [pause] This is a quotable line about building in public today. You know, basically we ship.");
    expect(s.map((x) => x.id)).toContain("filler");
    expect(s.find((x) => x.id === "chapters")?.estimateCredits).toBe(2);
    expect(improveSuggestions("short")).toEqual([]);
  });
  it("context picker finds chapters with timestamps", () => {
    const items = contextItems("00:00 Intro\n12:30 Deep dive\nbody");
    expect(items[0]?.detail).toContain("12:30");
    expect(atMatches("use @brand", items)[0]?.id).toBe("brand");
  });
  it("tools grouped, inapplicable greyed with reason", () => {
    expect(new Set(AI_TOOLS.map((t) => t.group)).size).toBe(4);
    const cleanup = AI_TOOLS.find((t) => t.id === "cleanup")!;
    expect(toolAvailability(cleanup, false)).toMatch(/Editor/);
    expect(toolAvailability(cleanup, true)).toBeNull();
  });
});
