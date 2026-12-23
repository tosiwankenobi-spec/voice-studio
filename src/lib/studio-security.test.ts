import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  signedIn: false,
  registered: false,
  insertFails: false,
  ownsVoice: false,
  pronunciations: [] as { term: string; say_as: string }[],
  pronunciationSettings: null as unknown,
  stored: [] as string[],
  removed: [] as string[],
  heard: "",
  previews: 0,
  existingClones: 0,
  plan: null as string | null,
  cloneCreationsToday: 0,
  attestations: [] as Record<string, unknown>[],
  slotFull: false,
  refunded: false,
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: "auth" }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        state.attestations.push(row);
        return { select: () => ({ single: async () => ({ data: { id: "att-1" }, error: null }) }) };
      },
      update: (patch: Record<string, unknown>) => ({
        eq: async () => {
          state.attestations.push(patch);
          return { error: null };
        },
      }),
    }),
  },
}));
vi.mock("@/lib/usage", () => ({
  recordAIUsage: vi.fn(async () => "res-test"),
  refundAIUsage: vi.fn(async () => true),
  refundOnProviderFailure: async (
    _context: unknown,
    _reservation: unknown,
    run: () => Promise<unknown>,
  ) => {
    try {
      return await run();
    } catch (e) {
      const { isRefundableFailure } = await import("./provider-error");
      if (isRefundableFailure(e)) state.refunded = true;
      throw e;
    }
  },
  UsageLimitError: class extends Error {},
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: unknown) => fn,
  createServerFn: () => {
    let protectedFn = false;
    let validate = (data: unknown): unknown => data;
    const builder = {
      middleware: () => {
        protectedFn = true;
        return builder;
      },
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return builder;
      },
      handler: (fn: (args: unknown) => unknown) => async (opts: { data: unknown }) => {
        if (protectedFn && !state.signedIn) throw new Error("Unauthorized");
        const supabase = {
          storage: {
            from: () => ({
              upload: async (path: string) => {
                state.stored.push(path);
                return { error: null };
              },
              remove: async (paths: string[]) => {
                state.removed.push(...paths);
                return { error: null };
              },
            }),
          },
          from: (table: string) => {
            let previewCount = false;
            const result = () =>
              table === "usage_events"
                ? {
                    count: previewCount ? state.previews : state.cloneCreationsToday,
                    data: null,
                    error: null,
                  }
                : table === "voices"
                  ? { count: state.existingClones, data: null, error: null }
                  : table === "pronunciations"
                    ? { data: state.pronunciations, error: null }
                    : { data: [], error: null };
            const chain: Record<string, unknown> = {
              insert: () => chain,
              update: () => chain,
              delete: () => chain,
              select: () => chain,
              eq: () => chain,
              in: () => chain,
              gt: (col: string) => {
                if (col === "created_at") previewCount = true;
                return chain;
              },
              gte: () => chain,
              order: () => chain,
              limit: () => chain,
              maybeSingle: async () =>
                table === "account_plans"
                  ? { data: state.plan ? { plan: state.plan } : null, error: null }
                  : table === "video_drafts"
                    ? {
                        data: state.pronunciationSettings
                          ? { scenes: [state.pronunciationSettings] }
                          : null,
                        error: null,
                      }
                    : { data: state.ownsVoice
                          ? { id: "owned", eleven_voice_id: "testVoice12345", sample_path: null, consent_path: null }
                          : null, error: null },
              single: async () => {
                state.registered = !state.insertFails;
                return state.insertFails
                  ? { error: new Error("Save failed"), data: null }
                  : { data: { id: "saved-id" }, error: null };
              },
              then: (resolve: (v: unknown) => void) => resolve(result()),
            };
            return chain;
          },
        };
        return fn({ data: validate(opts.data), context: { userId: "owner", supabase } });
      },
    };
    return builder;
  },
}));

import {
  askClaude,
  cloneMyVoice,
  generateSpeech,
  speakWithMyVoice,
  transcribeRecording,
} from "./studio.functions";
import { deleteMyVoice, planScenes, startVideo } from "./media.functions";
import { recordAIUsage } from "./usage";
import { audioExtension, consentSentence } from "./studio-validation";
import { authenticateImageRequest } from "./image-auth.server";

beforeEach(() => {
  vi.mocked(recordAIUsage).mockReset();
  state.signedIn = false;
  state.registered = false;
  state.insertFails = false;
  state.ownsVoice = false;
  state.pronunciations = [];
  state.pronunciationSettings = null;
  state.stored = [];
  state.previews = 0;
  state.existingClones = 0;
  state.plan = null;
  state.cloneCreationsToday = 0;
  state.attestations = [];
  state.slotFull = false;
  state.refunded = false;
  state.removed = [];
  state.heard = consentSentence("Jeff");
  vi.stubEnv("ELEVENLABS_API_KEY", "test-only");
  vi.stubEnv("LOVABLE_API_KEY", "test-only");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            String(url).includes("/audio/transcriptions") || String(url).includes("/speech-to-text")
              ? { text: state.heard, words: [] }
              : String(url).includes("/with-timestamps")
                ? {
                    audio_base64: btoa("fake-mp3"),
                    alignment: {
                      characters: [..."Vocalis"],
                      character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
                      character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
                    },
                  }
                : state.slotFull && String(url).includes("/voices/add")
                  ? { detail: { message: "voice_limit_reached: maximum voices" } }
                  : { voice_id: "testVoice12345" },
          ),
          { status: state.slotFull && String(url).includes("/voices/add") ? 400 : 200 },
        ),
    ),
  );
});

describe("AI access", () => {
  const calls = [
    ["speech", () => generateSpeech({ data: { text: "Hello", voice: "Kore" } })],
    ["Claude", () => askClaude({ data: { text: "Hello", instruction: "Polish" } })],
    ["transcription", () => transcribeRecording({ data: new FormData() })],
    ["voice cloning", () => cloneMyVoice({ data: new FormData() })],
    [
      "cloned speech",
      () => speakWithMyVoice({ data: { text: "Hello", voiceId: "testVoice12345" } }),
    ],
    ["scene planning", () => planScenes({ data: { script: "Hello" } })],
  ] as const;
  for (const [name, call] of calls)
    it(`${name} rejects signed-out callers without spending credits`, async () => {
      await expect(call()).rejects.toThrow("Unauthorized");
      expect(fetch).not.toHaveBeenCalled();
    });
  it("image requests require a bearer session", async () => {
    expect(
      await authenticateImageRequest(new Request("https://example.test/api/generate-image")),
    ).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("cloned speech rejects a voice not owned by the caller", async () => {
    state.signedIn = true;
    await expect(
      speakWithMyVoice({ data: { text: "Hello", voiceId: "testVoice12345" } }),
    ).rejects.toThrow("saved voices");
    expect(fetch).not.toHaveBeenCalled();
  });
});

function recording(consent?: string, spoken = true) {
  const form = new FormData();
  form.append("file", new File(["recorded speech"], "voice.wav", { type: "audio/wav" }));
  if (consent) form.append("consent", consent);
  form.append("attestation", "2026-12-23-v1");
  if (spoken) {
    form.append(
      "consent_audio",
      new File(["consent speech"], "consent.webm", { type: "audio/webm" }),
    );
    form.append("consent_name", "Jeff");
  }
  return form;
}

describe("Voice permission and registration", () => {
  it("rejects cloning without explicit permission", async () => {
    state.signedIn = true;
    await expect(cloneMyVoice({ data: recording() })).rejects.toThrow("permission");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("saves an authenticated consented clone before returning its ID", async () => {
    state.signedIn = true;
    expect(await cloneMyVoice({ data: recording("true") })).toEqual({
      id: "saved-id",
      voiceId: "testVoice12345",
    });
    expect(state.registered).toBe(true);
  });
  it("requires a spoken consent recording", async () => {
    state.signedIn = true;
    await expect(cloneMyVoice({ data: recording("true", false) })).rejects.toThrow(
      "consent sentence",
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it("refuses to copy when the spoken consent doesn't match, before creating the clone", async () => {
    state.signedIn = true;
    state.heard = "testing one two three";
    await expect(cloneMyVoice({ data: recording("true") })).rejects.toThrow("didn't match");
    // Consent is checked via ElevenLabs Scribe (Phase 1); the clone itself
    // must never be created on a mismatch.
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes("/voices/add"))).toBe(false);
    expect(state.stored).toEqual([]);
  });
  it("stores the consent recording with the voice", async () => {
    state.signedIn = true;
    await cloneMyVoice({ data: recording("true") });
    expect(state.stored).toEqual([expect.stringMatching(/^owner\/consent\/.+\.webm$/)]);
  });
  it("deletes the provider clone if saving fails", async () => {
    state.signedIn = true;
    state.insertFails = true;
    await expect(cloneMyVoice({ data: recording("true") })).rejects.toThrow("Couldn't save");
    expect(fetch).toHaveBeenLastCalledWith(
      "https://api.elevenlabs.io/v1/voices/testVoice12345",
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(state.removed).toEqual(state.stored);
  });
  it("blocks a second clone before charging, with delete-to-replace wording", async () => {
    state.signedIn = true;
    state.existingClones = 1;
    await expect(cloneMyVoice({ data: recording("true") })).rejects.toThrow(
      "Delete your existing clone",
    );
    expect(recordAIUsage).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("grandfathered full-access accounts are not blocked by existing clones", async () => {
    state.signedIn = true;
    state.existingClones = 3;
    state.plan = "full";
    expect(await cloneMyVoice({ data: recording("true") })).toEqual({
      id: "saved-id",
      voiceId: "testVoice12345",
    });
  });
  it("requires the written attestation", async () => {
    state.signedIn = true;
    const form = recording("true");
    form.delete("attestation");
    await expect(cloneMyVoice({ data: form })).rejects.toThrow("attestation");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("records the attestation before creating the clone", async () => {
    state.signedIn = true;
    await cloneMyVoice({ data: recording("true") });
    expect(state.attestations[0]).toMatchObject({
      speaker_name: "Jeff",
      attestation_version: "2026-12-23-v1",
      status: "pending",
    });
    expect(String(state.attestations[0]?.['attestation_text'])).toMatch(/impersonate/);
    expect(state.attestations.at(-1)).toMatchObject({ status: "created" });
  });
  it("deleting a clone deletes the provider voice, freeing the slot", async () => {
    state.signedIn = true;
    state.ownsVoice = true;
    state.existingClones = 1;
    await deleteMyVoice({ data: { id: "123e4567-e89b-12d3-a456-426614174000" } });
    expect(fetch).toHaveBeenCalledWith(
      "https://api.elevenlabs.io/v1/voices/testVoice12345",
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(state.attestations.at(-1)).toMatchObject({ status: "deleted" });
  });
  it("slot-full provider error is honest and refundable", async () => {
    state.signedIn = true;
    state.slotFull = true;
    await expect(cloneMyVoice({ data: recording("true") })).rejects.toThrow(
      "temporarily full",
    );
    expect(state.refunded).toBe(true);
  });
});

describe("Audio filenames", () => {
  it("names ElevenLabs MPEG audio mp3", () => expect(audioExtension("audio/mpeg")).toBe("mp3"));
  it("keeps WAV exports wav", () => expect(audioExtension("audio/wav")).toBe("wav"));
});

describe("Paid call usage gates", () => {
  const calls = [
    ["speech", () => generateSpeech({ data: { text: "Hello", voice: "Kore" } })],
    ["Claude", () => askClaude({ data: { text: "Hello", instruction: "Polish" } })],
    ["transcription", () => transcribeRecording({ data: recording() })],
    ["voice cloning", () => cloneMyVoice({ data: recording("true") })],
    ["scene planning", () => planScenes({ data: { script: "Hello" } })],
    ["video", () => startVideo({ data: { prompt: "A waving hand", seconds: 8 } })],
  ] as const;
  for (const [name, call] of calls)
    it(`${name} stops before the provider when usage is blocked`, async () => {
      state.signedIn = true;
      vi.mocked(recordAIUsage).mockRejectedValueOnce(new Error("60 AI calls in 10 minutes"));
      await expect(call()).rejects.toThrow("60 AI calls");
      expect(fetch).not.toHaveBeenCalled();
    });
});

describe("Take generation", () => {
  it("applies private pronunciations to stock speech and keeps input text unchanged", async () => {
    state.signedIn = true;
    state.pronunciations = [{ term: "Vocalis", say_as: "voh cal iss" }];
    vi.stubEnv("LOVABLE_API_KEY", "test-only");
    const data = { text: "Welcome to Vocalis", voice: "Kore" };
    await generateSpeech({ data });
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body)).contents[0].parts[0].text,
    ).toBe("Welcome to voh cal iss");
    expect(data.text).toBe("Welcome to Vocalis");
  });
  it("applies pronunciations to owned cloned speech", async () => {
    state.signedIn = true;
    state.ownsVoice = true;
    state.pronunciations = [{ term: "Vocalis", say_as: "voh cal iss" }];
    await speakWithMyVoice({ data: { text: "Vocalis", voiceId: "testVoice12345" } });
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body)).text).toBe("voh cal iss");
  });
  it("charges usage on the substituted spoken text", async () => {
    state.signedIn = true;
    state.pronunciations = [{ term: "Vocalis", say_as: "voh cal iss" }];
    await generateSpeech({ data: { text: "Welcome to Vocalis", voice: "Kore" } });
    expect(recordAIUsage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "owner" }),
      "tts",
      "Welcome to voh cal iss".length,
    );
  });
  it("honours the per-generation dictionary opt-out", async () => {
    state.signedIn = true;
    state.pronunciations = [{ term: "Vocalis", say_as: "voh cal iss" }];
    await generateSpeech({
      data: { text: "Welcome to Vocalis", voice: "Kore", useDictionary: false },
    });
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body)).contents[0].parts[0].text,
    ).toBe("Welcome to Vocalis");
  });
  it("honours the global dictionary switch and disabled entries", async () => {
    state.signedIn = true;
    state.pronunciations = [{ term: "Vocalis", say_as: "voh cal iss" }];
    state.pronunciationSettings = { enabled: false, meta: {} };
    await generateSpeech({ data: { text: "Welcome to Vocalis", voice: "Kore" } });
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body)).contents[0].parts[0].text,
    ).toBe("Welcome to Vocalis");
    state.pronunciationSettings = { enabled: true, meta: { vocalis: { enabled: false } } };
    await generateSpeech({ data: { text: "Welcome to Vocalis", voice: "Kore" } });
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls[1]?.[1]?.body)).contents[0].parts[0].text,
    ).toBe("Welcome to Vocalis");
  });
  it("uses the with-timestamps endpoint and returns word timings for cloned speech", async () => {
    state.signedIn = true;
    state.ownsVoice = true;
    const r = await speakWithMyVoice({ data: { text: "Vocalis", voiceId: "testVoice12345" } });
    expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain(
      "/v1/text-to-speech/testVoice12345/with-timestamps",
    );
    expect(r.timingSource).toBe("elevenlabs");
    expect(r.words).toEqual([{ w: "Vocalis", s: 0, e: 0.7 }]);
    expect(r.alignment?.characters.join("")).toBe("Vocalis");
  });
  it("sends saved-voice take speed, stress and break settings and reserves its usage", async () => {
    state.signedIn = true;
    state.ownsVoice = true;
    await speakWithMyVoice({
      data: {
        text: "Hello friend.",
        voiceId: "testVoice12345",
        delivery: { pace: "faster", emphasis: "friend", pause: 0.5 },
      },
    });
    const request = vi.mocked(fetch).mock.calls[0];
    const body = JSON.parse(String(request?.[1]?.body));
    expect(body.text).toBe('Hello FRIEND.<break time="0.5s"/>');
    expect(body.voice_settings.speed).toBe(1.15);
    expect(recordAIUsage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "owner" }),
      "cloned_tts",
      13,
    );
  });
  it("reserves usage for every generated stock take with delivery controls", async () => {
    state.signedIn = true;
    vi.stubEnv("LOVABLE_API_KEY", "test-only");
    await generateSpeech({
      data: {
        text: "Hello friend",
        voice: "Kore",
        delivery: { pace: "slower", emphasis: "friend", pause: 0.5 },
      },
    });
    expect(recordAIUsage).toHaveBeenCalledTimes(1);
    expect(recordAIUsage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "owner" }),
      "tts",
      expect.any(Number),
    );
    const call = vi.mocked(fetch).mock.calls[0];
    expect(JSON.parse(String(call?.[1]?.body)).contents[0].parts[0].text).toContain(
      'stressing the word "friend"',
    );
  });
  it("rejects unsupported pauses before spending", async () => {
    state.signedIn = true;
    await expect(
      generateSpeech({ data: { text: "Hello", voice: "Kore", delivery: { pause: 0.75 } } }),
    ).rejects.toThrow("pause");
    expect(recordAIUsage).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
describe("Free previews", () => {
  it("records previews as free usage", async () => {
    state.signedIn = true;
    await generateSpeech({ data: { text: "Hello there.", voice: "Kore", preview: true } });
    expect(recordAIUsage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "owner" }),
      "tts_preview",
      12,
    );
  });
  it("rejects long previews and stops at the daily cap before spending", async () => {
    state.signedIn = true;
    await expect(
      generateSpeech({ data: { text: "x".repeat(201), voice: "Kore", preview: true } }),
    ).rejects.toThrow("200 characters");
    state.previews = 30;
    await expect(
      generateSpeech({ data: { text: "Hi.", voice: "Kore", preview: true } }),
    ).rejects.toThrow("free previews");
    expect(recordAIUsage).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
