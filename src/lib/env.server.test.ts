import { afterEach, describe, expect, it, vi } from "vitest";
import { anthropicKey } from "./claude.server";
import { anthropicEnvKey, geminiEnvKey, resolveEnvSecret } from "./env.server";
import { geminiKey } from "./gemini.server";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("provider secret-name aliases", () => {
  it("accepts Jeff's mixed-case Gemini secret name", () => {
    expect(geminiEnvKey({ Gemini_api_key: "gemini-value" })).toBe("gemini-value");
  });

  it("accepts Jeff's Antropic spelling (missing H)", () => {
    expect(anthropicEnvKey({ Antropic_api_key: "anthropic-value" })).toBe("anthropic-value");
  });

  it("canonical names win over aliases and case variants", () => {
    expect(
      geminiEnvKey({
        GEMINI_API_KEY: "canonical",
        Gemini_api_key: "mixed-case",
        GOOGLE_API_KEY: "alias",
      }),
    ).toBe("canonical");
    expect(
      anthropicEnvKey({
        ANTHROPIC_API_KEY: "canonical",
        Antropic_api_key: "misspelled",
        CLAUDE_API_KEY: "alias",
      }),
    ).toBe("canonical");
  });

  it("known aliases win over separator/case scan matches", () => {
    expect(
      resolveEnvSecret("ANTHROPIC_API_KEY", ["ANTROPIC_API_KEY"], {
        "anthropic-api-key": "scan-match",
        ANTROPIC_API_KEY: "known-alias",
      }),
    ).toBe("known-alias");
  });

  it("scan is case- and separator-insensitive", () => {
    expect(geminiEnvKey({ "gemini-api-key": "hyphenated" })).toBe("hyphenated");
    expect(anthropicEnvKey({ anthropicapikey: "joined" })).toBe("joined");
    expect(anthropicEnvKey({ "antropic api key": "spaced-misspelling" })).toBe(
      "spaced-misspelling",
    );
  });

  it("empty values do not shadow usable aliases, and values are trimmed", () => {
    expect(geminiEnvKey({ GEMINI_API_KEY: "   ", Gemini_api_key: "  usable  " })).toBe("usable");
    expect(anthropicEnvKey({ ANTHROPIC_API_KEY: "", Antropic_api_key: " usable " })).toBe("usable");
  });

  it("returns null when no accepted spelling has a value", () => {
    expect(geminiEnvKey({ OTHER_KEY: "nope" })).toBeNull();
    expect(anthropicEnvKey({ ANTHROPIC_API_KEY: " " })).toBeNull();
  });

  it("provider key functions read aliases from process.env", () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("Gemini_api_key", "process-gemini");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("Antropic_api_key", "process-anthropic");

    expect(geminiKey()).toBe("process-gemini");
    expect(anthropicKey()).toBe("process-anthropic");
  });
});
