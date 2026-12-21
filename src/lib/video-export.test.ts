// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { DEFAULT_BRAND } from "./brand";
import { exportVideo, videoCues, exportLength } from "./video-export";

const state = {
  clock: 0,
  events: [] as string[],
  starts: [] as number[],
  closed: false,
  stopped: 0,
  loadFails: false,
  loadDelay: 0,
  loadAbort: null as AbortController | null,
  recordAbort: null as AbortController | null,
  frames: 0,
  drawn: 0,
  rafPaused: false,
};
beforeEach(() => {
  Object.assign(state, {
    clock: 0,
    events: [],
    starts: [],
    closed: false,
    stopped: 0,
    loadFails: false,
    loadDelay: 0,
    loadAbort: null,
    recordAbort: null,
    frames: 0,
    drawn: 0,
    rafPaused: false,
  });
  const ctx = new Proxy(
    {
      measureText: (text: string) => ({ width: text.length * 10 }),
      drawImage: () => state.drawn++,
    },
    { get: (o, k) => Reflect.get(o, k) ?? (() => {}), set: (o, k, v) => Reflect.set(o, k, v) },
  );
  vi.stubGlobal("document", {
    fonts: { load: async () => [] },
    createElement: () => ({
      getContext: () => ctx,
      captureStream: () => ({
        getVideoTracks: () => [{ stop: () => state.stopped++, requestFrame: () => state.frames++ }],
      }),
    }),
  });
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 100;
      naturalHeight = 100;
      onload = () => {};
      onerror = () => {};
      set src(value: string) {
        state.events.push("load:" + value);
        const ready = () => {
          if (state.loadAbort) state.loadAbort.abort();
          else if (state.loadFails) this.onerror();
          else this.onload();
        };
        if (state.loadDelay) setTimeout(ready, state.loadDelay);
        else queueMicrotask(ready);
      }
    },
  );
  vi.stubGlobal(
    "AudioContext",
    class {
      sampleRate = 44100;
      get currentTime() {
        return state.clock;
      }
      createBuffer() {
        return { duration: 1 };
      }
      createGain() {
        return {
          gain: { value: 1, setValueAtTime: () => {}, linearRampToValueAtTime: () => {} },
          connect: () => {},
        };
      }
      async resume() {}
      async close() {
        state.closed = true;
      }
      createMediaStreamDestination() {
        return { stream: { getAudioTracks: () => [{ stop: () => state.stopped++ }] } };
      }
      async decodeAudioData() {
        state.events.push("decode");
        return { duration: 2 };
      }
      createBufferSource() {
        return {
          buffer: null,
          loop: false,
          connect: () => {},
          disconnect: () => {},
          stop: () => {},
          start: (at: number) => state.starts.push(at),
        };
      }
    },
  );
  vi.stubGlobal(
    "MediaStream",
    class {
      constructor(private tracks: { stop: () => void }[]) {}
      getTracks() {
        return this.tracks;
      }
      getVideoTracks() {
        return this.tracks.slice(0, 1);
      }
    },
  );
  vi.stubGlobal(
    "MediaRecorder",
    class {
      static isTypeSupported() {
        return true;
      }
      state = "inactive";
      onstop = () => {};
      ondataavailable = (event: { data: Blob }) => {
        void event;
      };
      start() {
        this.state = "recording";
        state.events.push("record");
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable({ data: new Blob(["video"]) });
        queueMicrotask(() => this.onstop());
      }
    },
  );
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    if (state.rafPaused) return 1; // backgrounded tab: rAF never fires
    queueMicrotask(() => {
      if (state.recordAbort) state.recordAbort.abort();
      state.clock += 0.25;
      callback();
    });
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("preloads all images and audio, then schedules narration without per-scene loading gaps", async () => {
  const scenes = [
    { image: "one.png", audio: "data:audio/wav;base64,AA==", seconds: 2, text: "First scene" },
    { image: "two.png", audio: "data:audio/wav;base64,AA==", seconds: 2, text: "Second scene" },
  ];
  const options = {
    brand: { ...DEFAULT_BRAND, introText: "Hello", outroText: "Goodbye", logoUrl: null },
  };
  const blob = await exportVideo(scenes, () => {}, options);
  expect(state.events).toEqual(["load:one.png", "decode", "load:two.png", "decode", "record"]);
  expect(state.starts).toEqual([0, 2, 4]); // silent anchor + narration
  expect(state.clock).toBe(exportLength(scenes, options));
  expect(videoCues(scenes, options)[0]!.s - videoCues(scenes)[0]!.s).toBe(2);
  expect(blob.size).toBeGreaterThan(0);
  expect(state.closed).toBe(true);
  expect(state.stopped).toBe(2);
});
it("cancels during image preparation without starting a recorder", async () => {
  const controller = new AbortController();
  state.loadAbort = controller;
  await expect(
    exportVideo([{ image: "one.png", seconds: 2 }], () => {}, { signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(state.events).not.toContain("record");
  expect(state.closed).toBe(true);
});
it("stops recording and releases audio and capture tracks on cancellation", async () => {
  const controller = new AbortController();
  state.recordAbort = controller;
  await expect(
    exportVideo([{ image: "one.png", seconds: 2 }], () => {}, { signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(state.events).toContain("record");
  expect(state.closed).toBe(true);
  expect(state.stopped).toBe(2);
});
it("releases the audio context if a scene image fails to load", async () => {
  state.loadFails = true;
  await expect(exportVideo([{ image: "broken.png", seconds: 2 }], () => {})).rejects.toThrow(
    "Couldn't load a scene image",
  );
  expect(state.events).not.toContain("record");
  expect(state.closed).toBe(true);
});
it("rejects invalid durations before creating browser resources", async () => {
  await expect(exportVideo([{ seconds: NaN }], () => {})).rejects.toThrow("valid duration");
  expect(state.events).toEqual([]);
});

it("exports captions at the recording's actual word times instead of estimating them", () => {
  const scenes = [
    {
      seconds: 4,
      text: "Hello there",
      words: [
        { w: "Hello", s: 1, e: 1.4 },
        { w: "there", s: 2.5, e: 3 },
      ],
    },
  ];
  const cues = videoCues(scenes, { captions: "subtitle" });
  expect(cues[0]?.words[0]?.s).toBe(1);
  expect(cues[0]?.words[1]?.s).toBe(2.5);
});

it("rejects invalid original-video offsets before starting paid-free browser export", async () => {
  await expect(
    exportVideo([{ seconds: 3, video: "source.mp4", videoStart: -1 }], () => {}),
  ).rejects.toThrow("valid recording start");
  expect(state.events).toEqual([]);
});

it("allows a healthy preload batch to exceed thirty seconds in total", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  state.loadDelay = 20000;
  const result = exportVideo(
    [
      { image: "one.png", seconds: 1 },
      { image: "two.png", seconds: 1 },
    ],
    () => {},
  );
  await vi.advanceTimersByTimeAsync(40000);
  expect((await result).size).toBeGreaterThan(0);
  expect(state.events).toContain("record");
});
it("rejects an individual stalled media load", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  state.loadDelay = 40000;
  const result = expect(
    exportVideo([{ image: "stalled.png", seconds: 1 }], () => {}),
  ).rejects.toThrow("Media loading timed out");
  await vi.advanceTimersByTimeAsync(30000);
  await result;
  expect(state.events).not.toContain("record");
});

it("image-only export with a transition and outro runs full length, anchored and drawn", async () => {
  const scenes = [
    { image: "one.png", seconds: 4 },
    { image: "two.png", seconds: 1, transition: { type: "crossfade" as const, duration: 1 } },
    { image: "two.png", seconds: 3 },
  ];
  const options = {
    format: "16:9" as const,
    extraAudio: [],
    brand: { ...DEFAULT_BRAND, introText: "", outroText: "Goodbye", logoUrl: null },
  };
  const blob = await exportVideo(scenes, () => {}, options);
  expect(exportLength(scenes, options)).toBe(11); // 8s scenes + 3s outro
  expect(state.clock).toBeGreaterThanOrEqual(11);
  expect(state.starts).toEqual([0]); // silent anchor only — no audio sources
  expect(state.drawn).toBeGreaterThan(10); // scenes actually drawn, not just the outro
  expect(state.frames).toBeGreaterThan(10); // frames presented to the recorder
  expect(blob.size).toBeGreaterThan(0);
});

it("watchdog keeps drawing when rAF is paused (backgrounded tab)", async () => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"],
  });
  state.rafPaused = true;
  const scenes = [
    { image: "one.png", seconds: 4 },
    { image: "two.png", seconds: 4, transition: { type: "slide" as const, duration: 1 } },
  ];
  const result = exportVideo(scenes, () => {}, { extraAudio: [] });
  // Advance wall/audio time in watchdog steps; each interval tick draws.
  for (let i = 0; i < 60; i++) {
    state.clock += 0.2;
    await vi.advanceTimersByTimeAsync(200);
  }
  const blob = await result;
  expect(blob.size).toBeGreaterThan(0);
  expect(state.drawn).toBeGreaterThan(5);
  expect(state.frames).toBeGreaterThan(5);
});
