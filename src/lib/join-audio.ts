import { encodeWavSamples } from "./audio";
import { encodeMp3Samples, type ExportFormat } from "./mp3";
import { normalizeChannels, type LoudnessPresetId, type LoudnessReport } from "./loudness";
import { trimSilence } from "./patch";
import { joinTakeSamples } from "./take-delivery";

/** Decodes audio clips, trims their edge silence and joins them with the given pauses into one WAV or MP3. */
export async function joinAudio(
  items: { url: string; pause: number }[],
  format: ExportFormat = "wav",
  loudness: LoudnessPresetId = "off",
  onLoudness?: (report: LoudnessReport) => void,
): Promise<Blob> {
  if (!items.length) throw new Error("Nothing to join yet.");
  const context = new AudioContext({ sampleRate: 44100 });
  try {
    const decoded = [];
    for (const item of items) {
      const res = await fetch(item.url);
      const audio = await context.decodeAudioData(await res.arrayBuffer());
      const channels = Array.from({ length: audio.numberOfChannels }, (_, i) =>
        audio.getChannelData(i),
      );
      decoded.push({
        channels: trimSilence(channels, context.sampleRate).channels,
        pause: item.pause,
      });
    }
    const samples = joinTakeSamples(decoded, context.sampleRate);
    const normalized = normalizeChannels(samples, context.sampleRate, loudness);
    onLoudness?.(normalized);
    return format === "mp3"
      ? encodeMp3Samples(normalized.channels, context.sampleRate)
      : encodeWavSamples(normalized.channels, context.sampleRate);
  } finally {
    await context.close();
  }
}

/** Decoded length of an audio clip in seconds. */
export async function clipSeconds(url: string) {
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await (await fetch(url)).arrayBuffer());
    return audio.duration;
  } finally {
    await context.close();
  }
}
