import type { VeraRoute } from "./vera";

/**
 * Home hero prompt — pure outcome-chip + upload logic.
 *
 * Phase 2 of the Descript-inspired upgrades (inspiration only): the home
 * hero asks "What can I help you with?" and outcome chips feed Vera's
 * action mode, so every outcome becomes a plan card with an exact credit
 * estimate and an approve gate before anything spends. Signed out, chips
 * route honestly instead: free browser tools stay free with no account,
 * account-only outcomes say sign-in up front — a chip never pretends a
 * paid/account action ran.
 *
 * The upload affordance hands the chosen recording to Studio Sound
 * in-memory (same tab, SPA navigation): the file never leaves the device
 * and is gone on refresh, which the UI states plainly.
 */

export type HomeOutcome = {
  id: "cleanup" | "rough-cut" | "clips" | "dub" | "episode";
  label: string;
  /** Prompt sent through Vera's real send path when signed in. */
  prompt: string;
  /** Where the chip goes signed out, with the honest reason on the chip. */
  signedOutRoute: VeraRoute;
  signedOutNote: string;
  /** Exact-cost note shown before the tap; plan card repeats the estimate. */
  costNote: string;
};

export const HOME_OUTCOMES: readonly HomeOutcome[] = [
  {
    id: "cleanup",
    label: "Clean up recording",
    prompt: "Make me a cleanup plan for my recording — clean up the sound and level it for podcast loudness",
    signedOutRoute: "/enhance",
    signedOutNote: "Free tool, no account",
    costNote: "Free on your device",
  },
  {
    id: "rough-cut",
    label: "Rough cut",
    prompt: "Make me a rough cut plan for my recording — transcribe it, cut the fillers and mistakes, tighten the pauses",
    signedOutRoute: "/editor",
    signedOutNote: "Editor — transcription needs sign-in",
    costNote: "Cleanup free · transcription priced in Editor",
  },
  {
    id: "clips",
    label: "Create clips",
    prompt: "Make me a plan to create clips from my recording — find the best moments as captioned social clips",
    signedOutRoute: "/audiogram",
    signedOutNote: "Free audiogram tool, no account",
    costNote: "Free to set up · clip export free",
  },
  {
    id: "dub",
    label: "Translate & dub",
    prompt: "Make me a dub plan — translate my recording and revoice it in another language",
    signedOutRoute: "/dubbing",
    signedOutNote: "Dubbing studio — stages need sign-in",
    costNote: "Priced per stage in Dubbing studio",
  },
  {
    id: "episode",
    label: "Script to episode",
    prompt: "Make me an episode from my script — polish the script, save it, and set up the voice",
    signedOutRoute: "/auth",
    signedOutNote: "Sign in to run this",
    costNote: "AI polish 2 credits · speech priced before it generates",
  },
];

/** Hero prompt text → Vera prompt. Empty input never dispatches. */
export function homePrompt(raw: string): string | null {
  const prompt = raw.trim().replace(/\s+/g, " ");
  return prompt ? prompt.slice(0, 1000) : null;
}

/* ---------- upload handoff (in-memory, same tab only) ---------- */

export const HOME_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;

/** Validate a hero upload before anything is stashed or navigated. */
export function homeUploadBlock(file: { size: number; type: string; name: string }): string | null {
  if (file.type && !/^(audio|video)\//.test(file.type))
    return "That file isn't audio or video — choose a recording.";
  if (!file.type && !/\.(mp3|wav|m4a|aac|ogg|opus|flac|webm|mp4|mov)$/i.test(file.name))
    return "That file isn't audio or video — choose a recording.";
  if (!(file.size > 0)) return "That file is empty — choose a recording with sound in it.";
  if (file.size > HOME_UPLOAD_MAX_BYTES)
    return "That file is over 50 MB — trim it down before uploading.";
  return null;
}

let pendingUpload: File | null = null;

/** Stash the hero upload for Studio Sound to consume once on mount. */
export function stashHomeUpload(file: File): void {
  pendingUpload = file;
}

/** Take (and clear) the pending hero upload — consumed exactly once. */
export function takeHomeUpload(): File | null {
  const file = pendingUpload;
  pendingUpload = null;
  return file;
}
