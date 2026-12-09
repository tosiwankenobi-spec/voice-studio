const FORMATS: Record<string, { ext: string; mime: string }> = {
  mp3: { ext: "mp3", mime: "audio/mpeg" },
  wav: { ext: "wav", mime: "audio/wav" },
  mp4: { ext: "mp4", mime: "video/mp4" },
  webm: { ext: "webm", mime: "video/webm" },
  png: { ext: "png", mime: "image/png" },
  jpg: { ext: "jpg", mime: "image/jpeg" },
  jpeg: { ext: "jpg", mime: "image/jpeg" },
  webp: { ext: "webp", mime: "image/webp" },
};

export function deliveryFile(blob: Blob, title: string, storagePath: string): File {
  const mime = blob.type.split(";")[0]?.toLowerCase() ?? "";
  const known = Object.values(FORMATS).find((format) => format.mime === mime || (format.ext === "wav" && ["audio/x-wav", "audio/wave"].includes(mime)));
  const extension = storagePath.split(".").pop()?.toLowerCase() ?? "";
  const format = known ?? FORMATS[extension];
  if (!format) throw new Error("This file format isn't supported for sharing yet.");
  const name = title.trim().replace(/[^\p{L}\p{N} _-]/gu, "").replace(/\s+/g, "-").slice(0, 70) || "vocalis-export";
  return new File([blob], `${name}.${format.ext}`, { type: format.mime });
}

export function matchesLibrarySearch(search: string, ...values: string[]): boolean {
  const query = search.trim().toLocaleLowerCase();
  return !query || values.join(" ").toLocaleLowerCase().includes(query);
}

export async function shareDelivery(file: File): Promise<"shared" | "cancelled"> {
  if (!navigator.canShare?.({ files: [file] }) || !navigator.share) throw new Error("Sharing isn't available in this browser. Download the file instead.");
  try {
    await navigator.share({ files: [file], title: file.name });
    return "shared";
  } catch (error) {
    if (typeof error === "object" && error !== null && "name" in error && error.name === "AbortError") return "cancelled";
    throw error;
  }
}