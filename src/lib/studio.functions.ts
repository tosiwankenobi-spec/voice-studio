import { speechUnits } from "@/lib/costs";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { consentMatches, requireVoiceConsent } from "@/lib/studio-validation";
import { FREE_PREVIEW_CHARS, FREE_PREVIEWS_PER_DAY } from "@/lib/costs";
import {
  recordAIUsage,
  refundAIUsage,
  refundOnProviderFailure,
  UsageLimitError,
} from "@/lib/usage";
import { elevenFailureError, gatewayFailureError, isRefundableFailure, ProviderFailureError } from "@/lib/provider-error";
import {
  CLONE_ATTESTATION_TEXT,
  CLONE_ATTESTATION_VERSION,
  CLONE_SLOT_FULL_MESSAGE,
  cloneLimitBlock,
  cloneRateBlock,
  isCloneSlotFull,
} from "@/lib/voice-clone";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  deliverySettings,
  deliveryPrompt,
  deliverySpeed,
  elevenText,
  elevenVoiceSettings,
  type Delivery,
} from "@/lib/take-delivery";
import {
  chunkText,
  stitchAudio,
  MAX_LONG_FORM_CHARS,
  MAX_TTS_REQUEST_CHARS,
} from "@/lib/long-form";
import {
  parseTaggedScript,
  segmentDelivery,
  spokenText,
  type TaggedSegment,
} from "@/lib/emotion-tags";
import { normalizeElevenVoices, remapElevenVoiceId, type LibraryVoice } from "@/lib/voice-library";
import { alignmentToWords, normalizeAlignment, type CharacterAlignment } from "@/lib/captions";

function toBase64(buf: Uint8Array) {
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000)
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

const GATEWAY = "https://ai.gateway.lovable.dev";
const TTS_MODEL = "google/gemini-3.1-flash-tts-preview";
const CLAUDE_MODEL = "anthropic/claude-sonnet-5";

export const VOICES = [
  "Kore",
  "Puck",
  "Charon",
  "Fenrir",
  "Aoede",
  "Leda",
  "Orus",
  "Zephyr",
] as const;

function key() {
  const k = process.env["LOVABLE_API_KEY"];
  if (!k) throw new Error("AI is not configured.");
  return k;
}

async function failure(res: Response) {
  const body = await res.text();
  let msg = body;
  try {
    const j = JSON.parse(body);
    msg = j?.error?.message ?? j?.message ?? body;
  } catch {
    /* Keep the provider response when it is not JSON. */
  }
  return gatewayFailureError(res.status, String(msg));
}

type Ctx = { supabase: SupabaseClient<Database>; userId: string };

/** Free previews: short (first-sentence) clips that cost no credits, capped per day. */
async function reservePreview(
  context: Ctx,
  text: string,
  kind: "tts_preview" | "elevenlabs_preview" = "tts_preview",
) {
  if (text.length > FREE_PREVIEW_CHARS)
    throw new Error(`Free previews are limited to ${FREE_PREVIEW_CHARS} characters.`);
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const { count, error } = await context.supabase
    .from("usage_events")
    .select("id", { count: "exact", head: true })
    .eq("user_id", context.userId)
    .in("kind", ["tts_preview", "elevenlabs_preview"])
    .gt("created_at", since.toISOString());
  if (error || count === null)
    throw new Error("Couldn't check your free previews. Please try again.");
  if (count >= FREE_PREVIEWS_PER_DAY)
    throw new Error(
      `You've used today's ${FREE_PREVIEWS_PER_DAY} free previews. Generate the full clip instead.`,
    );
  return recordAIUsage(context, kind, text.length);
}

export const generateSpeech = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      text: string;
      voice: string;
      style?: string;
      delivery?: Partial<Delivery>;
      preview?: boolean;
      useDictionary?: boolean;
    }) => {
      const text = String(d.text ?? "").trim();
      if (!text || !spokenText(text)) throw new Error("Write something first.");
      if (text.length > MAX_LONG_FORM_CHARS)
        throw new Error(`Keep scripts under ${MAX_LONG_FORM_CHARS.toLocaleString()} characters.`);
      parseTaggedScript(text); // segment cap check before any spend
      const voice = (VOICES as readonly string[]).includes(d.voice) ? d.voice : "Kore";
      return {
        text,
        voice,
        style: String(d.style ?? "").slice(0, 200),
        delivery: d.delivery ? deliverySettings(d.delivery) : null,
        preview: d.preview === true,
        useDictionary: d.useDictionary !== false,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { synthesizeStockSpeech } = await import("./tts.server");
    const baseStyle = [data.style, data.delivery ? deliveryPrompt(data.delivery) : ""]
      .filter(Boolean)
      .join(". ");
    const { audio, mime } = await synthesizeStockSpeech(context, {
      text: data.text,
      voiceName: data.voice,
      style: data.style,
      delivery: data.delivery,
      useDictionary: data.useDictionary,
      reserve: async (spoken) =>
        data.preview
          ? reservePreview(context, spoken)
          : recordAIUsage(context, "tts", speechUnits(spoken, baseStyle)),
    });
    return {
      audio: toBase64(audio),
      mime,
      words: [] as { w: string; s: number; e: number }[],
      alignment: null as CharacterAlignment | null,
      timingSource: "estimated" as const,
    };
  });

export const askClaude = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { text: string; instruction: string }) => {
    const instruction = String(d.instruction ?? "").trim();
    if (!instruction) throw new Error("Tell Claude what to do.");
    return { text: String(d.text ?? "").slice(0, 8000), instruction: instruction.slice(0, 1000) };
  })
  .handler(async ({ data, context }) => {
    const { callClaude } = await import("./claude.server");
    const reservation = await recordAIUsage(context, "claude", 1);
    return refundOnProviderFailure(context, reservation, async () => {
      const out = await callClaude({
        maxTokens: 4000,
        system:
          "You are a voiceover script writer inside a voice studio. Return ONLY the finished script text that will be read aloud — no titles, notes, markdown, or commentary. Write for the ear: natural rhythm, clear sentences, spelled-out numbers.",
        user: `Current script:\n"""\n${data.text || "(empty)"}\n"""\n\nRequest: ${data.instruction}`,
      });
      return { text: out.trim() };
    });
  });

const MAX_UPLOAD = 25 * 1024 * 1024;

/**
 * ElevenLabs Scribe transcription (Phase 1 primary when the ElevenLabs key
 * exists — no Lovable gateway involved). Returns text + timed words from
 * one call. Throws elevenFailureError-mapped errors.
 */
async function scribeTranscribe(file: File): Promise<{ text: string; words: TimedWord[] }> {
  const fd = new FormData();
  fd.append("file", file, file.name);
  fd.append("model_id", "scribe_v2");
  fd.append("diarize", "true");
  const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST",
    headers: { "xi-api-key": elevenKey() },
    body: fd,
  });
  if (!r.ok) throw await elevenFailure(r);
  const j = (await r.json()) as {
    text?: string;
    words?: { text: string; start: number; end: number; type?: string; speaker_id?: string }[];
  };
  const words = cleanWords((j.words ?? []).filter((w) => (w.type ?? "word") === "word"));
  const text = (j.text ?? words.map((w) => w.w).join(" ")).trim();
  return { text, words };
}

export const transcribeRecording = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => {
    if (!(d instanceof FormData)) throw new Error("Upload a recording.");
    const file = d.get("file");
    if (!(file instanceof File) || !file.size) throw new Error("Upload a recording.");
    if (file.size > MAX_UPLOAD) throw new Error("Recordings must be under 25 MB.");
    if (!file.type.startsWith("audio/") && !file.type.startsWith("video/"))
      throw new Error("That file isn't audio or video.");
    const seconds = Number(d.get("seconds") ?? 0);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 2147483647)
      throw new Error("Invalid recording duration.");
    return { file, seconds };
  })
  .handler(async ({ data, context }) => {
    const reservation = await recordAIUsage(context, "transcription", data.seconds);
    return refundOnProviderFailure(context, reservation, async () => {
      // Phase 1: ElevenLabs Scribe is primary when its key exists (one
      // call gives text + word timings; word-timing usage still recorded
      // exactly as before). Gateway transcription only when no ElevenLabs.
      if (process.env["ELEVENLABS_API_KEY"]) {
        const wordsReservation = await recordAIUsage(
          context,
          "word_timings_elevenlabs",
          data.seconds,
        );
        try {
          const { text, words } = await scribeTranscribe(data.file);
          if (!text) throw new Error("No speech was found in that recording.");
          return { text, words };
        } catch (e) {
          if (isRefundableFailure(e)) await refundAIUsage(context, wordsReservation);
          throw e;
        }
      }
      const form = new FormData();
      form.append("model", "openai/gpt-transcribe");
      form.append("file", data.file, data.file.name);
      form.append("response_format", "json");
      const [res, words] = await Promise.all([
        fetch(`${GATEWAY}/v1/audio/transcriptions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key()}` },
          body: form,
        }),
        wordTimings(data.file, context, data.seconds).catch((e) => {
          if (e instanceof UsageLimitError) throw e;
          console.error("word timings failed", e);
          return [] as TimedWord[];
        }),
      ]);
      if (!res.ok) throw await failure(res);
      const j = (await res.json()) as { text?: string };
      const text = (j.text ?? "").trim();
      if (!text) throw new Error("No speech was found in that recording.");
      return { text, words };
    });
  });

/** A timed word. `sp` is a speaker label ("speaker_0", …) when the recording was diarized. */
type TimedWord = { w: string; s: number; e: number; sp?: string };

function cleanWords(list: unknown): TimedWord[] {
  if (!Array.isArray(list)) return [];
  const out: TimedWord[] = [];
  for (const x of list) {
    const w = String(x?.w ?? x?.text ?? "").trim();
    const s = Number(x?.s ?? x?.start);
    const e = Number(x?.e ?? x?.end);
    if (!w || !isFinite(s) || !isFinite(e) || e < s) continue;
    const prev = out[out.length - 1];
    const rawSp = x?.sp ?? x?.speaker_id ?? x?.speaker;
    const sp =
      rawSp === undefined || rawSp === null || rawSp === ""
        ? undefined
        : String(rawSp).slice(0, 40);
    out.push({
      w,
      s: Math.max(s, prev?.e ?? 0),
      e: Math.max(e, prev?.e ?? 0),
      ...(sp ? { sp } : {}),
    });
  }
  return out;
}

/** Times every spoken word. Uses ElevenLabs when the account has credits, otherwise an AI model. */
async function wordTimings(
  file: File,
  context: { supabase: SupabaseClient<Database>; userId: string },
  seconds: number,
): Promise<TimedWord[]> {
  const eleven = process.env["ELEVENLABS_API_KEY"];
  if (eleven) {
    const fd = new FormData();
    fd.append("file", file, file.name);
    fd.append("model_id", "scribe_v2");
    fd.append("diarize", "true");
    const elevenReservation = await recordAIUsage(context, "word_timings_elevenlabs", seconds);
    let r: Response;
    try {
      r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
        method: "POST",
        headers: { "xi-api-key": eleven },
        body: fd,
      });
    } catch (e) {
      if (isRefundableFailure(e)) await refundAIUsage(context, elevenReservation);
      throw e;
    }
    if (!r.ok) {
      // Provider-side failure: refund before falling back to AI timings so
      // the user isn't charged twice for one set of word timings.
      const failure = await elevenFailure(r);
      if (isRefundableFailure(failure)) await refundAIUsage(context, elevenReservation);
    }
    if (r.ok) {
      const j = (await r.json()) as {
        words?: { text: string; start: number; end: number; type?: string; speaker_id?: string }[];
      };
      const words = cleanWords((j.words ?? []).filter((w) => (w.type ?? "word") === "word"));
      if (words.length) return words;
    }
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000)
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  const format = ["wav", "mp3", "m4a", "ogg", "flac", "webm", "aac", "mp4"].includes(ext)
    ? ext
    : "mp3";
  const aiReservation = await recordAIUsage(context, "word_timings_ai", seconds);
  return refundOnProviderFailure(context, aiReservation, async () => {
    const { geminiKey, geminiChatCompletion, geminiFailure } = await import("./gemini.server");
    const chatBody = {
      response_format: { type: "json_object" },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: 'Transcribe this recording verbatim, including filler words (um, uh), and time every word precisely to 0.01 seconds from the start of the file. If more than one person speaks, label each word with its speaker as "sp": "speaker_0", "speaker_1", … in order of first appearance. Return ONLY JSON: {"words":[{"w":"word","s":start,"e":end,"sp":"speaker_0"}]}',
            },
            { type: "input_audio", input_audio: { data: btoa(bin), format } },
          ],
        },
      ],
    };
    const direct = !!geminiKey();
    const res = direct
      ? await geminiChatCompletion(chatBody)
      : await fetch(`${GATEWAY}/v1/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: "google/gemini-3.8-flash", ...chatBody }),
        });
    if (!res.ok) throw direct ? await geminiFailure(res) : await failure(res);
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = j.choices?.[0]?.message?.content ?? "";
    const start = raw.indexOf("{");
    const parsed = JSON.parse(raw.slice(start, raw.lastIndexOf("}") + 1)) as { words?: unknown };
    return cleanWords(parsed.words);
  });
}

const ELEVEN = "https://api.elevenlabs.io";

function elevenKey() {
  const k = process.env["ELEVENLABS_API_KEY"];
  if (!k) throw new Error("ElevenLabs isn't connected.");
  return k;
}

async function elevenFailure(res: Response) {
  const body = await res.text();
  let msg = body;
  try {
    const j = JSON.parse(body);
    msg = j?.detail?.message ?? j?.detail ?? body;
  } catch {
    /* Keep the provider response when it is not JSON. */
  }
  return elevenFailureError(res.status, String(msg));
}

export const cloneMyVoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => {
    if (!(d instanceof FormData)) throw new Error("Upload a recording.");
    requireVoiceConsent(d.get("consent"));
    if (d.get("attestation") !== CLONE_ATTESTATION_VERSION)
      throw new Error(
        "Tick the attestation: this is your own voice, or you have the speaker's documented permission, and you won't impersonate anyone.",
      );
    const file = d.get("file");
    if (!(file instanceof File) || !file.size) throw new Error("Upload a recording.");
    if (file.size > MAX_UPLOAD) throw new Error("Recordings must be under 25 MB.");
    if (!file.type.startsWith("audio/") && !file.type.startsWith("video/"))
      throw new Error("That file isn't audio or video.");
    const consentAudio = d.get("consent_audio");
    if (!(consentAudio instanceof File) || !consentAudio.size)
      throw new Error("Record the consent sentence first.");
    if (consentAudio.size > 5 * 1024 * 1024) throw new Error("The consent recording is too long.");
    if (!consentAudio.type.startsWith("audio/") && !consentAudio.type.startsWith("video/"))
      throw new Error("The consent recording isn't audio.");
    const speaker = String(d.get("consent_name") ?? "")
      .trim()
      .slice(0, 80);
    if (!speaker) throw new Error("Enter the speaker's name for the consent sentence.");
    return {
      file,
      consentAudio,
      speaker,
      name:
        String(d.get("name") ?? "My voice")
          .trim()
          .slice(0, 80) || "My voice",
    };
  })
  .handler(async ({ data, context }) => {
    // Clone fences before reserving credits: 1 active clone per Creator
    // account (slots are shared on Vocalis's ElevenLabs account);
    // grandfathered full-access accounts are exempt. Blocked = not charged.
    const [existing, planRow, today] = await Promise.all([
      context.supabase
        .from("voices")
        .select("id", { count: "exact", head: true })
        .eq("user_id", context.userId),
      context.supabase
        .from("account_plans")
        .select("plan")
        .eq("user_id", context.userId)
        .maybeSingle(),
      context.supabase
        .from("usage_events")
        .select("id", { count: "exact", head: true })
        .eq("user_id", context.userId)
        .eq("kind", "voice_clone")
        .gt("units", 0)
        .gte("created_at", new Date(new Date().setHours(0, 0, 0, 0)).toISOString()),
    ]);
    if (existing.error || existing.count === null || planRow.error)
      throw new Error("Couldn't check your voice clones. Please try again.");
    const { currentSubscription, loadSubscriptions } = await import("./plans");
    const subscriptions = await loadSubscriptions(context.supabase, context.userId);
    const paid = currentSubscription(subscriptions.rows, Date.now())?.product_id === "creator_plan";
    const grandfathered = planRow.data?.plan === "full" && !paid;
    const limitBlock = cloneLimitBlock({
      existingClones: existing.count,
      grandfatheredFullAccess: grandfathered,
    });
    if (limitBlock) throw new UsageLimitError(limitBlock);
    if (!today.error && today.count !== null) {
      const rateBlock = cloneRateBlock(today.count);
      if (rateBlock) throw new UsageLimitError(rateBlock);
    }
    const reservation = await recordAIUsage(context, "voice_clone", 1);
    return refundOnProviderFailure(context, reservation, async () => {
      // 1. Check the spoken consent before copying anything. Phase 1:
      // ElevenLabs Scribe primary when its key exists; gateway otherwise.
      let transcript: string;
      if (process.env["ELEVENLABS_API_KEY"]) {
        transcript = (await scribeTranscribe(data.consentAudio)).text;
      } else {
        const cform = new FormData();
        cform.append("model", "openai/gpt-transcribe");
        cform.append("file", data.consentAudio, data.consentAudio.name || "consent.webm");
        cform.append("response_format", "json");
        const heard = await fetch(`${GATEWAY}/v1/audio/transcriptions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key()}` },
          body: cform,
        });
        if (!heard.ok) throw await failure(heard);
        transcript = String(((await heard.json()) as { text?: string }).text ?? "");
      }
      if (!consentMatches(transcript, data.speaker)) {
        await refundAIUsage(context, reservation);
        throw new Error(
          "The consent recording didn't match the sentence, so you weren't charged. Read it clearly, word for word, and try again.",
        );
      }
      // 2. Keep the consent recording with the voice.
      const ext = data.consentAudio.type.includes("mp4")
        ? "m4a"
        : data.consentAudio.type.includes("wav")
          ? "wav"
          : data.consentAudio.type.includes("mpeg")
            ? "mp3"
            : "webm";
      const consentPath = `${context.userId}/consent/${crypto.randomUUID()}.${ext}`;
      const stored = await context.supabase.storage
        .from("clips")
        .upload(consentPath, data.consentAudio, {
          contentType: data.consentAudio.type || "audio/webm",
        });
      if (stored.error) throw new Error("Couldn't save the consent recording. Please try again.");
      // Attestation record (who/when/exact wording) lands BEFORE the provider
      // clone exists, service-role only; kept after deletion as audit trail.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const attestation = await supabaseAdmin
        .from("voice_clone_attestations")
        .insert({
          user_id: context.userId,
          speaker_name: data.speaker,
          attestation_text: CLONE_ATTESTATION_TEXT,
          attestation_version: CLONE_ATTESTATION_VERSION,
          consent_path: consentPath,
          status: "pending",
        })
        .select("id")
        .single();
      if (attestation.error || !attestation.data) {
        await context.supabase.storage.from("clips").remove([consentPath]);
        throw new Error("Couldn't record the voice attestation. Please try again.");
      }
      const markAttestation = async (patch: Record<string, string>) => {
        await supabaseAdmin
          .from("voice_clone_attestations")
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq("id", attestation.data.id);
      };
      const form = new FormData();
      form.append("name", `Vocalis – ${data.file.name}`.slice(0, 100));
      form.append("files", data.file, data.file.name);
      form.append("remove_background_noise", "true");
      const res = await fetch(`${ELEVEN}/v1/voices/add`, {
        method: "POST",
        headers: { "xi-api-key": elevenKey() },
        body: form,
      });
      if (!res.ok) {
        await context.supabase.storage.from("clips").remove([consentPath]);
        await markAttestation({ status: "failed" });
        const detail = await res.clone().text().catch(() => "");
        // Shared slots full is Vocalis-side, not the user's fault: refundable.
        if (isCloneSlotFull(res.status, detail))
          throw new ProviderFailureError(CLONE_SLOT_FULL_MESSAGE, "elevenlabs", res.status);
        throw await elevenFailure(res);
      }
      const j = (await res.json()) as { voice_id: string };
      // Register before returning so closing the browser cannot abandon the clone.
      const { data: row, error } = await context.supabase
        .from("voices")
        .insert({
          name: data.name,
          eleven_voice_id: j.voice_id,
          user_id: context.userId,
          consent_path: consentPath,
          consented_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      if (error || !row) {
        const cleanup = await fetch(`${ELEVEN}/v1/voices/${encodeURIComponent(j.voice_id)}`, {
          method: "DELETE",
          headers: { "xi-api-key": elevenKey() },
        });
        if (!cleanup.ok && cleanup.status !== 404)
          console.error("Failed to clean up unsaved voice", cleanup.status);
        await context.supabase.storage.from("clips").remove([consentPath]);
        await markAttestation({ status: "failed", eleven_voice_id: j.voice_id });
        throw new Error("Couldn't save the copied voice. Please try again.");
      }
      await markAttestation({
        status: "created",
        eleven_voice_id: j.voice_id,
        voice_row_id: row.id,
      });
      return { id: row.id, voiceId: j.voice_id };
    });
  });

async function fetchLibraryVoices(): Promise<LibraryVoice[]> {
  const res = await fetch(`${ELEVEN}/v1/voices`, { headers: { "xi-api-key": elevenKey() } });
  if (!res.ok) throw await elevenFailure(res);
  return normalizeElevenVoices(await res.json());
}

/** ElevenLabs stock voice library (premade/professional). Gemini VOICES remain the fallback in the UI. */
export const listVoiceLibrary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    if (!process.env["ELEVENLABS_API_KEY"])
      return { available: false, voices: [] as LibraryVoice[] };
    try {
      return { available: true, voices: await fetchLibraryVoices() };
    } catch (e) {
      console.error("voice library failed", e);
      return { available: false, voices: [] as LibraryVoice[] };
    }
  });

function fromBase64(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * ElevenLabs speech via the with-timestamps endpoint, so library and cloned
 * voices return real character alignment for word-timed captions. Long-form
 * chunks are offset by each chunk's aligned duration; if any chunk lacks
 * alignment, timings are dropped (callers fall back to estimated captions).
 */
async function elevenSpeak(
  data: {
    text: string;
    voiceId: string;
    delivery: Delivery | null;
    speed: number | null;
    preview: boolean;
    useDictionary?: boolean;
  },
  context: Ctx,
) {
  // Emotion tags map to per-segment voice settings; [pause] becomes an
  // ElevenLabs break tag. Tags are never spoken and never counted.
  const segments = parseTaggedScript(data.text);
  // Dictionary substitution before usage: premium cap + credits count the
  // substituted spoken text, matching the estimates users approve.
  const { loadPronunciationDictionary, pronounceSegments } = await import("./pronunciation.server");
  const dictionary =
    data.useDictionary === false
      ? []
      : await loadPronunciationDictionary(context.supabase, context.userId);
  const { pronounced, spoken } = pronounceSegments(
    segments.map((s) => s.text),
    dictionary,
  );
  const reservation = data.preview
    ? await reservePreview(context, spoken, "elevenlabs_preview")
    : await recordAIUsage(context, "cloned_tts", spoken.length);
  try {
    const parts: Uint8Array[] = [];
    // Flatten to (segment, chunk) jobs so alignment offsets stay in order.
    const jobs: { segment: TaggedSegment; chunk: string; last: boolean }[] = [];
    segments.forEach((segment, i) => {
      for (const chunk of chunkText(pronounced[i]!)) jobs.push({ segment, chunk, last: false });
    });
    if (jobs.length) jobs[jobs.length - 1]!.last = true;
    const merged: CharacterAlignment = {
      characters: [],
      character_start_times_seconds: [],
      character_end_times_seconds: [],
    };
    let offset = 0;
    let aligned = true;
    for (const job of jobs) {
      const delivery = segmentDelivery(data.delivery, job.segment);
      const base: Delivery = delivery ?? {
        pace: "normal",
        emotion: "natural",
        emphasis: "",
        pause: 0,
      };
      const res = await fetch(
        `${ELEVEN}/v1/text-to-speech/${data.voiceId}/with-timestamps?output_format=mp3_44100_128`,
        {
          method: "POST",
          headers: { "xi-api-key": elevenKey(), "Content-Type": "application/json" },
          body: JSON.stringify({
            // Break goes before the segment's speech (pauseBefore) — elevenText
            // appends its break, so prefix manually when needed.
            text:
              (job.segment.pauseBefore > 0 && parts.length
                ? `<break time="${job.segment.pauseBefore}s"/>`
                : "") + elevenText(job.chunk, { ...base, pause: job.last ? base.pause : 0 }),
            model_id: "eleven_multilingual_v2",
            voice_settings: {
              ...(delivery ? elevenVoiceSettings(delivery) : { stability: 0.5, style: 0 }),
              similarity_boost: 0.85,
              use_speaker_boost: true,
              ...(data.speed !== null
                ? { speed: data.speed }
                : delivery
                  ? { speed: deliverySpeed(delivery) }
                  : {}),
            },
          }),
        },
      );
      if (!res.ok) throw await elevenFailure(res);
      const j = (await res.json()) as {
        audio_base64?: string;
        alignment?: unknown;
        normalized_alignment?: unknown;
      };
      if (!j.audio_base64) throw new Error("ElevenLabs returned no audio.");
      parts.push(fromBase64(j.audio_base64));
      // Prefer alignment (script as written) over normalized_alignment.
      const a = normalizeAlignment(j.alignment) ?? normalizeAlignment(j.normalized_alignment);
      if (!a) aligned = false;
      else {
        if (merged.characters.length) offset += job.segment.pauseBefore;
        if (merged.characters.length) {
          merged.characters.push(" ");
          merged.character_start_times_seconds.push(offset);
          merged.character_end_times_seconds.push(offset);
        }
        merged.characters.push(...a.characters);
        merged.character_start_times_seconds.push(
          ...a.character_start_times_seconds.map((t) => t + offset),
        );
        merged.character_end_times_seconds.push(
          ...a.character_end_times_seconds.map((t) => t + offset),
        );
        offset += a.character_end_times_seconds[a.character_end_times_seconds.length - 1] ?? 0;
      }
    }
    const alignment = aligned && merged.characters.length ? merged : null;
    return {
      audio: toBase64(stitchAudio(parts, "audio/mpeg")),
      mime: "audio/mpeg",
      words: alignmentToWords(alignment),
      alignment,
      timingSource: alignment ? ("elevenlabs" as const) : ("estimated" as const),
    };
  } catch (e) {
    if (isRefundableFailure(e)) await refundAIUsage(context, reservation);
    throw e;
  }
}

const elevenInput = (d: {
  text: string;
  voiceId: string;
  delivery?: Partial<Delivery>;
  speed?: number;
  preview?: boolean;
  useDictionary?: boolean;
}) => {
  const text = String(d.text ?? "").trim();
  if (!text || !spokenText(text)) throw new Error("Write something first.");
  if (text.length > MAX_LONG_FORM_CHARS)
    throw new Error(`Keep scripts under ${MAX_LONG_FORM_CHARS.toLocaleString()} characters.`);
  parseTaggedScript(text); // segment cap check before any spend
  if (!/^[A-Za-z0-9]{10,40}$/.test(String(d.voiceId))) throw new Error("Invalid voice.");
  // Saved presets may still carry an expiring Default voice ID; remap server-side too.
  return {
    text,
    voiceId: remapElevenVoiceId(d.voiceId),
    delivery: d.delivery ? deliverySettings(d.delivery) : null,
    speed: d.speed === undefined ? null : Math.min(1.2, Math.max(0.7, Number(d.speed) || 1)),
    preview: d.preview === true,
    useDictionary: d.useDictionary !== false,
  };
};

/** Speak with an ElevenLabs stock/library voice; id must be in the account library (not a clone). */
export const speakWithLibraryVoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(elevenInput)
  .handler(async ({ data, context }) => {
    const voices = await fetchLibraryVoices();
    if (!voices.some((v) => v.id === data.voiceId))
      throw new Error("Choose a voice from the library.");
    return elevenSpeak(data, context);
  });

export const speakWithMyVoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      text: string;
      voiceId: string;
      delivery?: Partial<Delivery>;
      speed?: number;
      preview?: boolean;
      useDictionary?: boolean;
    }) => {
      const text = String(d.text ?? "").trim();
      if (!text || !spokenText(text)) throw new Error("Write something first.");
      if (text.length > MAX_LONG_FORM_CHARS)
        throw new Error(`Keep scripts under ${MAX_LONG_FORM_CHARS.toLocaleString()} characters.`);
      parseTaggedScript(text); // segment cap check before any spend
      if (!/^[A-Za-z0-9]{10,40}$/.test(String(d.voiceId))) throw new Error("Invalid voice.");
      // Explicit speed (used by dubbing to fit timing) overrides the delivery pace. ElevenLabs accepts 0.7–1.2.
      const speed =
        d.speed === undefined ? null : Math.min(1.2, Math.max(0.7, Number(d.speed) || 1));
      return {
        text,
        voiceId: d.voiceId,
        delivery: d.delivery ? deliverySettings(d.delivery) : null,
        speed,
        preview: d.preview === true,
        useDictionary: d.useDictionary !== false,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { data: owned, error } = await context.supabase
      .from("voices")
      .select("id")
      .eq("eleven_voice_id", data.voiceId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error || !owned) throw new Error("Choose one of your saved voices.");
    return elevenSpeak(data, context);
  });

/**
 * Voice changer (speech-to-speech): re-voices a recording into a premium
 * library voice or one of the user's own copied voices, keeping timing and
 * delivery. Provider bills by input duration (1,000 ElevenLabs credits/min,
 * max 5 min); usage is reserved before the call so the credit + premium-cap
 * gates fail closed. Stock Gemini voices are TTS-only and cannot be targets.
 */
export const convertVoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => {
    if (!(d instanceof FormData)) throw new Error("Add a recording to convert.");
    const file = d.get("file");
    if (!(file instanceof File) || !file.size) throw new Error("Add a recording to convert.");
    if (file.size > MAX_UPLOAD) throw new Error("Recordings must be under 25 MB.");
    if (!file.type.startsWith("audio/") && !file.type.startsWith("video/"))
      throw new Error("That file isn't audio.");
    const voiceId = String(d.get("voiceId") ?? "");
    if (!/^[A-Za-z0-9]{10,40}$/.test(voiceId)) throw new Error("Choose a target voice.");
    const seconds = Number(d.get("seconds") ?? 0);
    if (!Number.isFinite(seconds) || seconds <= 0)
      throw new Error("We couldn't read that audio's length.");
    if (seconds > 300)
      throw new Error(
        "Voice changing is limited to 5 minutes per conversion — the voice provider's cap. Trim it or split it into parts.",
      );
    return {
      file,
      voiceId: remapElevenVoiceId(voiceId),
      seconds,
      removeNoise: d.get("removeNoise") === "true",
    };
  })
  .handler(async ({ data, context }) => {
    // Target must be a library voice or the user's own copied voice.
    const [library, owned] = await Promise.all([
      fetchLibraryVoices().catch(() => [] as LibraryVoice[]),
      context.supabase
        .from("voices")
        .select("id")
        .eq("eleven_voice_id", data.voiceId)
        .eq("user_id", context.userId)
        .maybeSingle(),
    ]);
    if (!library.some((v) => v.id === data.voiceId) && !owned.data)
      throw new Error("Choose a premium voice or one of your saved voices.");
    const reservation = await recordAIUsage(context, "voice_changer", data.seconds);
    return refundOnProviderFailure(context, reservation, async () => {
      const form = new FormData();
      form.append("audio", data.file, data.file.name || "recording.webm");
      form.append("model_id", "eleven_multilingual_sts_v2");
      form.append("remove_background_noise", data.removeNoise ? "true" : "false");
      form.append(
        "voice_settings",
        JSON.stringify({
          stability: 0.5,
          similarity_boost: 0.85,
          style: 0,
          use_speaker_boost: true,
        }),
      );
      const res = await fetch(
        `${ELEVEN}/v1/speech-to-speech/${data.voiceId}?output_format=mp3_44100_128`,
        { method: "POST", headers: { "xi-api-key": elevenKey() }, body: form },
      );
      if (!res.ok) throw await elevenFailure(res);
      const audio = new Uint8Array(await res.arrayBuffer());
      if (!audio.length) throw new Error("ElevenLabs returned no audio.");
      return { audio: toBase64(audio), mime: "audio/mpeg" };
    });
  });

/**
 * AI voice isolation (paid, 20 credits per started minute, minimum 20).
 * Mirrors convertVoice: authenticated, format/size/duration validated
 * before any reservation, credits reserved first via the shared usage
 * helper, ElevenLabs key server-only, and any provider failure refunds
 * the reservation exactly with a provider-named "you weren't charged"
 * error. Does not count against the premium character cap. Trial and
 * credit-pack credits spend on it (not trial-blocked).
 */
export const isolateVoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => {
    if (!(d instanceof FormData)) throw new Error("Add a recording to isolate.");
    const file = d.get("file");
    if (!(file instanceof File) || !file.size) throw new Error("Add a recording to isolate.");
    const seconds = Number(d.get("seconds") ?? 0);
    return { file, seconds };
  })
  .handler(async ({ data, context }) => {
    const { isolationBlock, runVoiceIsolation } = await import("@/lib/voice-isolation");
    // Cap + format enforced server-side BEFORE reserving: an over-cap or
    // unsupported clip never spends.
    const block = isolationBlock({
      seconds: data.seconds,
      bytes: data.file.size,
      type: data.file.type,
      name: data.file.name,
    });
    if (block) throw new Error(block);
    const { elevenLabsEnvKey } = await import("@/lib/env.server");
    const apiKey = elevenLabsEnvKey();
    if (!apiKey)
      throw new Error(
        "ElevenLabs isn't connected, so AI voice isolation can't run. You weren't charged any Vocalis credits for this attempt.",
      );
    const out = await runVoiceIsolation({
      reserve: (seconds) => recordAIUsage(context, "voice_isolation", seconds),
      refund: (reservationId) => refundAIUsage(context, reservationId),
      fetchFn: fetch,
      apiKey,
      file: data.file,
      fileName: data.file.name || "recording.mp3",
      seconds: data.seconds,
      failure: elevenFailure,
    });
    return { audio: toBase64(out.audio), mime: out.mime, credits: out.credits };
  });
