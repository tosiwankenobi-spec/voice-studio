import { describe, expect, it } from "vitest";
import { creditsFor } from "./costs";
import {
  VERA_SPEECH_MAX_CHARS,
  approvePlan,
  consumeApproval,
  estimateFromQuestion,
  estimatePlanCredits,
  planFromQuestion,
  readVeraSetup,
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
    // 1 credit writing + stock speech for ~450 chars = 1 credit.
    expect(plan.estimateCredits).toBe(1 + creditsFor("tts", 450));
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

describe("plan validation / injection", () => {
  const base = () => JSON.parse(JSON.stringify(planFromQuestion("make my podcast intro")));

  it("accepts a template plan and recomputes the estimate", () => {
    const raw = base();
    raw.estimateCredits = 9999;
    const plan = validateVeraPlan(raw)!;
    expect(plan.estimateCredits).toBe(2);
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
