const STOCK_VOICES = ["Kore", "Puck", "Charon", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr"];

export type PresetSettings = { voice: string; style: string };

export function presetInput(name: string, settings: PresetSettings) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) throw new Error("Name your preset using 1–60 characters.");
  if (!STOCK_VOICES.includes(settings.voice)) throw new Error("Choose a stock voice to save a preset.");
  if (settings.style.length > 500) throw new Error("Keep the delivery style under 500 characters.");
  return { name: trimmed, voice: settings.voice, style: settings.style };
}

/** Copy only reusable performance settings, never script text or generated audio. */
export function presetSettings(preset: PresetSettings): PresetSettings {
  return { voice: preset.voice, style: preset.style };
}