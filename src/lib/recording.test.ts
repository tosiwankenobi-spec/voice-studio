import { describe, expect, it } from "vitest";
import {
  capsFromNavigator,
  formatRecordTime,
  MAX_RECORD_SECONDS,
  recordLimitMessage,
  recordLimitReached,
  recordNearLimit,
  recordSizeWarning,
  nextRecordState,
  pickMimeType,
  recordErrorMessage,
  recordSupport,
  recordingFileName,
} from "./recording";
import { detectFillers, fillerCutPlan, mergeCutRanges } from "./cleanup";

const words = (text: string) =>
  text.split(" ").map((w, i) => ({ w, s: i * 0.4, e: i * 0.4 + 0.3 }));

describe("recording state machine", () => {
  it("walks countdown → recording → pause → resume → review → retake", () => {
    let s = nextRecordState("idle", "start");
    expect(s).toBe("countdown");
    s = nextRecordState(s, "countdown-done");
    s = nextRecordState(s, "pause");
    expect(s).toBe("paused");
    s = nextRecordState(s, "resume");
    s = nextRecordState(s, "stop");
    expect(s).toBe("review");
    expect(nextRecordState(s, "retake")).toBe("idle");
  });
  it("ignores invalid events and recovers from error", () => {
    expect(nextRecordState("idle", "pause")).toBe("idle");
    expect(nextRecordState("recording", "fail")).toBe("error");
    expect(nextRecordState("error", "reset")).toBe("idle");
  });
});

describe("recording support", () => {
  it("mobile without display capture: screen off with honest note, camera/mic on", () => {
    const caps = capsFromNavigator(
      { mediaDevices: { getUserMedia() {} }, userAgent: "Android" },
      true,
    );
    const support = recordSupport(caps);
    expect(support.find((s) => s.mode === "screen")?.supported).toBe(false);
    expect(support.find((s) => s.mode === "screen")?.note).toMatch(/mobile/i);
    expect(support.find((s) => s.mode === "camera")?.supported).toBe(true);
    expect(support.find((s) => s.mode === "mic")?.supported).toBe(true);
  });
  it("no MediaRecorder: nothing supported", () => {
    const support = recordSupport({
      mediaRecorder: false,
      getUserMedia: true,
      getDisplayMedia: true,
      isMobile: false,
    });
    expect(support.every((s) => !s.supported)).toBe(true);
  });
  it("picks mime by mode and names files", () => {
    expect(pickMimeType("screen", (t) => t === "video/mp4")).toBe("video/mp4");
    expect(pickMimeType("mic", () => false)).toBe("");
    expect(recordingFileName("mic", "audio/mp4", new Date("2026-12-21T07:00:00Z"))).toMatch(
      /^Microphone recording .*\.m4a$/,
    );
    expect(formatRecordTime(65)).toBe("1:05");
  });
  it("permission errors are plain", () => {
    const err = new Error("denied");
    err.name = "NotAllowedError";
    expect(recordErrorMessage(err, "screen")).toMatch(/blocked or cancelled/);
  });
});

describe("recording length cap", () => {
  it("allows 30 minutes, warns in the last minute, then auto-stops", () => {
    expect(MAX_RECORD_SECONDS).toBe(30 * 60);
    expect(recordLimitReached(5 * 60)).toBe(false);
    expect(recordLimitReached(MAX_RECORD_SECONDS - 1)).toBe(false);
    expect(recordLimitReached(MAX_RECORD_SECONDS)).toBe(true);
    expect(recordNearLimit(MAX_RECORD_SECONDS - 61)).toBe(false);
    expect(recordNearLimit(MAX_RECORD_SECONDS - 60)).toBe(true);
    expect(recordNearLimit(MAX_RECORD_SECONDS)).toBe(false);
    expect(recordLimitMessage()).toMatch(/30-minute limit/);
    expect(recordLimitMessage()).toMatch(/nothing was lost/);
    expect(recordSizeWarning("mic")).toMatch(/30 minutes/);
    expect(recordSizeWarning("screen")).toMatch(/25 MB/);
  });
});

describe("filler cleanup v2", () => {
  it("flags discourse like but preserves meaningful like", () => {
    const filler = detectFillers(words("So, like, we went home and, like, slept"));
    expect(filler.filter((f) => f.category === "like")).toHaveLength(2);
    for (const sentence of [
      "I like cats a lot",
      "It looks like rain today",
      "I would like some tea",
      "I feel like going home",
      "Do it like this please",
    ])
      expect(
        detectFillers(words(sentence)).filter((f) => f.category === "like"),
        sentence,
      ).toHaveLength(0);
  });
  it("flags hedges only when they hedge", () => {
    expect(detectFillers(words("Basically, the plan worked")).map((f) => f.label)).toContain(
      "Basically,",
    );
    expect(detectFillers(words("The job is basically finished now"))).toHaveLength(0);
    expect(detectFillers(words("I was sort of tired")).some((f) => f.category === "hedges")).toBe(
      true,
    );
    expect(detectFillers(words("It is a sort of bird"))).toHaveLength(0);
  });
  it("detects retaken phrases and flags the first attempt", () => {
    const found = detectFillers(words("welcome to the show welcome to the show everyone"));
    const retake = found.find((f) => f.category === "retakes");
    expect(retake?.indices).toEqual([0, 1, 2, 3]);
    expect(retake?.start).toBe(0);
  });
  it("categories can be switched off", () => {
    const found = detectFillers(words("um you know basically, yes"), {
      sounds: false,
      phrases: false,
      hedges: false,
    });
    expect(found).toHaveLength(0);
  });
  it("cut plan merges adjacent removals and keeps neighbour edges", () => {
    const ws = words("hello um uh world");
    const plan = fillerCutPlan(ws, [1, 2]);
    expect(plan).toHaveLength(1);
    expect(plan[0]?.start).toBeCloseTo((0.3 + 0.4) / 2);
    expect(plan[0]?.end).toBeCloseTo((1.1 + 1.2) / 2);
    expect(
      mergeCutRanges([
        { start: 2, end: 3 },
        { start: 0, end: 1 },
        { start: 0.9, end: 1.5 },
      ]),
    ).toEqual([
      { start: 0, end: 1.5 },
      { start: 2, end: 3 },
    ]);
  });
});
