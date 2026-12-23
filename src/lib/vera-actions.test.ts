import { describe, expect, it } from "vitest";
import { creditsFor } from "./costs";
import {
  VERA_SPEECH_MAX_CHARS,
  applyRequestedDuration,
  approvePlan,
  consumeApproval,
  durationTarget,
  estimateFromQuestion,
  estimatePlanCredits,
  fitScriptToDuration,
  parseRequestedDurationSeconds,
  planDurationLabel,
  planFromQuestion,
  readVeraSetup,
  scriptInstruction,
  validateVeraPlan,
} from "./vera-actions";

describe("vera action plans", () => {
  it("podcast intro template: write+save+generate+setup with estimate", () => {
    const plan = planFromQuestion("make my podcast intro for Small Shop Stories")!;
    expect(plan.kind).toBe("podcast_intro");
    expect(plan.tool).toBe("/voice");
    expect(plan.steps.map((s) => s.type)).toEqual([
      "write_script",
      "save_script",
      "generate_speech",
      "setup_studio",
    ]);
    // 2 credits writing + stock speech for ~450 chars = 2 credits.
    expect(plan.estimateCredits).toBe(2 + creditsFor("tts", 450));
  });

  it("dialogue template casts two voices and never generates in-panel", () => {
    const plan = planFromQuestion("create a dialogue scene with two hosts")!;
    expect(plan.kind).toBe("dialogue");
    expect(plan.voices).toHaveLength(2);
    expect(plan.steps.some((s) => s.type === "generate_speech")).toBe(false);
    expect(plan.steps.some((s) => s.type === "setup_dialogue")).toBe(true);
  });

  it("user-supplied script skips AI writing and estimates exact speech", () => {
    const text = "Welcome to the show. ".repeat(10).trim();
    const plan = planFromQuestion(`narrate this: "${text}"`)!;
    expect(plan.scriptSource).toBe("user");
    expect(plan.steps.some((s) => s.type === "write_script")).toBe(false);
    expect(plan.estimateCredits).toBe(creditsFor("tts", text.length));
  });

  it("over-cap user script drops in-panel generation (studio handoff)", () => {
    const text = "word ".repeat(600).trim();
    expect(text.length).toBeGreaterThan(VERA_SPEECH_MAX_CHARS);
    const plan = planFromQuestion(`narrate this: "${text}"`)!;
    expect(plan.steps.some((s) => s.type === "generate_speech")).toBe(false);
  });

  it("how-questions are not make requests", () => {
    expect(planFromQuestion("how do I make a podcast?")).toBeNull();
    expect(planFromQuestion("what does voice cloning cost?")).toBeNull();
  });

  it("estimate maths matches costs.ts and spends nothing", () => {
    expect(estimateFromQuestion("how much for 2000 characters?")!.text).toContain(
      `stock voice ${creditsFor("tts", 2000)} credits`,
    );
    expect(estimateFromQuestion("what would 2 minutes cost?")!.text).toContain("1,800 characters");
    expect(estimateFromQuestion("how much is Creator?")).toBeNull();
    const plan = planFromQuestion("make an ad for my candle shop")!;
    expect(estimatePlanCredits(plan).credits).toBe(creditsFor("claude", 1));
  });
});

describe("requested duration", () => {
  it("parses seconds and minutes from the goal", () => {
    expect(parseRequestedDurationSeconds("make a 10 second podcast intro")).toBe(10);
    expect(parseRequestedDurationSeconds("make my podcast intro, 10 seconds")).toBe(10);
    expect(parseRequestedDurationSeconds("create a 30-second ad")).toBe(30);
    expect(parseRequestedDurationSeconds("write a 2 minute narration")).toBe(120);
    expect(parseRequestedDurationSeconds("make a 1.5-minute video")).toBe(90);
    expect(parseRequestedDurationSeconds("90 secs intro please")).toBe(90);
    expect(parseRequestedDurationSeconds("make a ten second intro")).toBe(10);
    expect(parseRequestedDurationSeconds("half a minute promo")).toBe(30);
    expect(parseRequestedDurationSeconds("make my podcast intro")).toBeNull();
  });

  it("10s budget is 150 chars / 25 words", () => {
    expect(durationTarget(10)).toEqual({ seconds: 10, maxChars: 150, maxWords: 25 });
    expect(durationTarget(60)).toEqual({ seconds: 60, maxChars: 900, maxWords: 150 });
  });

  it("plan carries the duration into target, estimate and card label", () => {
    const plan = planFromQuestion("make a 10 second podcast intro for Small Shop Stories")!;
    expect(plan.targetSeconds).toBe(10);
    expect(plan.targetChars).toBe(150);
    expect(plan.estimateCredits).toBe(2 + creditsFor("tts", 150));
    expect(plan.estimateNote).toContain("~10s (≤150 characters)");
    expect(planDurationLabel(plan)).toBe("target ~10s (≤25 words)");
    expect(planDurationLabel(planFromQuestion("make my podcast intro")!)).toBeNull();
  });

  it("script instruction states the hard word/char limit", () => {
    const plan = planFromQuestion("make a 10 second podcast intro")!;
    const instruction = scriptInstruction(plan);
    expect(instruction).toContain("about 10 seconds");
    expect(instruction).toContain("AT MOST 25 words");
    expect(instruction).toContain("AT MOST 150 characters");
  });

  it("model plan length is overridden by the goal duration", () => {
    const raw = JSON.parse(JSON.stringify(planFromQuestion("make my podcast intro")));
    raw.targetChars = 450;
    const plan = applyRequestedDuration(validateVeraPlan(raw)!, "make a 10 second intro");
    expect(plan.targetSeconds).toBe(10);
    expect(plan.targetChars).toBe(150);
  });

  it("long requested duration drops in-panel generation", () => {
    const plan = planFromQuestion("make a 3 minute podcast intro")!;
    expect(plan.targetChars).toBe(2700);
    expect(plan.steps.some((s) => s.type === "generate_speech")).toBe(false);
  });

  it("trims an over-long script at a sentence boundary to fit", () => {
    // ~26s of speech for a 10s target, like the live defect.
    const script =
      "Welcome to Small Shop Stories, the show for people building something of their own. " +
      "Every week we share one honest lesson from a real small business owner. " +
      "No fluff, no hype, just what actually worked and what it cost. " +
      "Grab a coffee, settle in, and let's get started with today's story.";
    expect(script.length).toBeGreaterThan(150 * 1.3);
    const fitted = fitScriptToDuration(script, 10);
    expect(fitted.trimmed).toBe(true);
    expect(fitted.text.length).toBeLessThanOrEqual(150);
    expect(fitted.text.endsWith(".")).toBe(true);
  });

  it("leaves scripts within 130% of budget untouched", () => {
    const script = "Welcome to the show. ".repeat(8).trim(); // 175 chars < 195
    expect(fitScriptToDuration(script, 10)).toEqual({ text: script, trimmed: false });
    expect(fitScriptToDuration(script, null)).toEqual({ text: script, trimmed: false });
  });

  it("word-boundary cuts a single over-long sentence to the word limit", () => {
    const script = `${"word ".repeat(60).trim()}.`;
    const fitted = fitScriptToDuration(script, 10);
    expect(fitted.trimmed).toBe(true);
    expect(fitted.text.split(/\s+/).length).toBeLessThanOrEqual(25);
    expect(fitted.text.length).toBeLessThanOrEqual(151);
  });
});

describe("plan validation / injection", () => {
  const base = () => JSON.parse(JSON.stringify(planFromQuestion("make my podcast intro")));

  it("accepts a template plan and recomputes the estimate", () => {
    const raw = base();
    raw.estimateCredits = 9999;
    const plan = validateVeraPlan(raw)!;
    expect(plan.estimateCredits).toBe(4);
  });

  it("rejects unknown actions, routes, voices and clone steps", () => {
    for (const mutate of [
      (r: Record<string, unknown>) => (r["steps"] = [{ type: "clone_voice", label: "x" }]),
      (r: Record<string, unknown>) => (r["tool"] = "https://evil.example"),
      (r: Record<string, unknown>) => (r["voices"] = ["../../etc"]),
      (r: Record<string, unknown>) => (r["kind"] = "admin"),
      (r: Record<string, unknown>) => (r["steps"] = []),
    ]) {
      const raw = base();
      mutate(raw);
      expect(validateVeraPlan(raw)).toBeNull();
    }
  });

  it("rejects over-cap generation plans from the model", () => {
    const raw = base();
    raw.scriptSource = "user";
    raw.scriptText = "x".repeat(VERA_SPEECH_MAX_CHARS + 1);
    expect(validateVeraPlan(raw)).toBeNull();
  });
});

describe("approval gate", () => {
  const plan = () => planFromQuestion("make my podcast intro")!;

  it("no approval, no execution", () => {
    expect(consumeApproval(null, plan(), true)).toBeNull();
  });

  it("signed-out can never execute", () => {
    const p = plan();
    expect(consumeApproval(approvePlan(p), p, false)).toBeNull();
  });

  it("approval is single-use", () => {
    const p = plan();
    const used = consumeApproval(approvePlan(p), p, true)!;
    expect(used.used).toBe(true);
    expect(consumeApproval(used, p, true)).toBeNull();
  });

  it("editing the plan invalidates the approval", () => {
    const p = plan();
    const approval = approvePlan(p);
    const edited = { ...p, brief: "something else entirely" };
    expect(consumeApproval(approval, edited, true)).toBeNull();
  });
});

describe("studio setup handoff", () => {
  it("round-trips a valid setup and rejects junk/kind mismatch", () => {
    const raw = JSON.stringify({
      id: "123e4567-e89b-12d3-a456-426614174000",
      kind: "dialogue",
      script: "HOST: Hi\nGUEST: Hello",
      voice: "Kore",
      cast: { HOST: "Kore", GUEST: "Puck" },
    });
    expect(readVeraSetup(raw, "dialogue")?.cast["GUEST"]).toBe("Puck");
    expect(readVeraSetup(raw, "voice")).toBeNull();
    expect(readVeraSetup("{nope", "voice")).toBeNull();
    expect(readVeraSetup(null, "voice")).toBeNull();
  });
});

describe("audiobook batch plan", () => {
  it("make an audiobook plans Batch Studio setup only — no in-panel generation", () => {
    const plan = planFromQuestion("make an audiobook from my novel")!;
    expect(plan.kind).toBe("audiobook");
    expect(plan.tool).toBe("/batch");
    expect(plan.steps.some((s) => s.type === "generate_speech")).toBe(false);
    expect(plan.estimateCredits).toBe(0);
    expect(plan.estimateNote).toMatch(/priced there/);
  });

  it("batch setup handoff round-trips", () => {
    const raw = JSON.stringify({
      id: "123e4567-e89b-12d3-a456-426614174000",
      kind: "batch",
      script: "Chapter 1\nHello.",
      voice: "Kore",
      cast: {},
    });
    expect(readVeraSetup(raw, "batch")?.script).toContain("Chapter 1");
    expect(readVeraSetup(raw, "timeline")).toBeNull();
  });
});
