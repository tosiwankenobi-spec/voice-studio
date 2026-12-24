/**
 * Server-secret lookup that tolerates harmless naming variations.
 *
 * Project-secret UIs do not always enforce the canonical spelling. A key
 * saved as `Gemini_api_key` (or even `Antropic_api_key`) is still the key
 * Jeff meant to provide, so provider setup should not silently fall back
 * to another service merely because of case or a known alias.
 *
 * Resolution order is deliberate:
 *   1. the canonical name, exactly;
 *   2. each known alias, exactly, in the order supplied;
 *   3. a case/separator-insensitive scan for the canonical name or an alias.
 *
 * Empty/whitespace-only values never shadow a later usable value. Values
 * are trimmed because pasted secrets commonly acquire surrounding space.
 */

export type EnvMap = Record<string, string | undefined>;

function usable(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function normalizedName(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function resolveEnvSecret(
  canonical: string,
  aliases: readonly string[] = [],
  env: EnvMap = process.env,
): string | null {
  const exactNames = [canonical, ...aliases];
  for (const name of exactNames) {
    const value = usable(env[name]);
    if (value) return value;
  }

  const wanted = new Set(exactNames.map(normalizedName));
  // Sort only for deterministic behaviour if several spellings exist. The
  // canonical/alias exact checks above have already established priority.
  for (const name of Object.keys(env).sort()) {
    if (!wanted.has(normalizedName(name))) continue;
    const value = usable(env[name]);
    if (value) return value;
  }

  return null;
}

export function geminiEnvKey(env: EnvMap = process.env): string | null {
  return resolveEnvSecret(
    "GEMINI_API_KEY",
    ["GOOGLE_GEMINI_API_KEY", "GOOGLE_API_KEY", "GEMINI_KEY"],
    env,
  );
}

export function anthropicEnvKey(env: EnvMap = process.env): string | null {
  return resolveEnvSecret(
    "ANTHROPIC_API_KEY",
    // ANTROPIC_API_KEY is Jeff's actual saved spelling (missing the H).
    ["ANTROPIC_API_KEY", "CLAUDE_API_KEY", "ANTHROPIC_KEY", "ANTROPIC_KEY"],
    env,
  );
}

export function elevenLabsEnvKey(env: EnvMap = process.env): string | null {
  return resolveEnvSecret("ELEVENLABS_API_KEY", ["ELEVENLABS_KEY", "ELEVEN_LABS_API_KEY"], env);
}

export function falEnvKey(env: EnvMap = process.env): string | null {
  // fal's own docs name the secret FAL_KEY; FAL_API_KEY is the spelling
  // people reach for first, so accept both (canonical wins).
  return resolveEnvSecret("FAL_KEY", ["FAL_API_KEY"], env);
}
