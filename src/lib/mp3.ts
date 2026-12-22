import { Mp3Encoder } from "@breezystack/lamejs";

export type ExportFormat = "wav" | "mp3";

const toInt16 = (samples: Float32Array) => {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]!));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out;
};

/** Encode interleaved-by-channel float samples as an MP3 blob (128 kbps default). */
export function encodeMp3Samples(
  channels: Float32Array[],
  sampleRate: number,
  bitrateKbps = 128,
): Blob {
  if (!channels.length || !channels[0]?.length) throw new Error("Nothing to export yet.");
  const stereo = channels.length > 1;
  const encoder = new Mp3Encoder(stereo ? 2 : 1, sampleRate, bitrateKbps);
  const left = toInt16(channels[0]!);
  const right = stereo ? toInt16(channels[1]!) : undefined;
  const parts: Uint8Array[] = [];
  const BLOCK = 1152;
  for (let i = 0; i < left.length; i += BLOCK) {
    const chunk = encoder.encodeBuffer(left.subarray(i, i + BLOCK), right?.subarray(i, i + BLOCK));
    if (chunk.length) parts.push(new Uint8Array(chunk));
  }
  const tail = encoder.flush();
  if (tail.length) parts.push(new Uint8Array(tail));
  if (!parts.length) throw new Error("MP3 export produced no audio.");
  return new Blob(
    parts.map((p) => p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength) as ArrayBuffer),
    {
      type: "audio/mpeg",
    },
  );
}

export function encodeMp3(buf: AudioBuffer): Blob {
  return encodeMp3Samples(
    Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)),
    buf.sampleRate,
  );
}
