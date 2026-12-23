/**
 * Voice-cloning fences (Jeff-approved paid plan step 4, 2026-12-23).
 * Clone slots live on Vocalis's single shared ElevenLabs account, so each
 * Creator account gets ONE active clone; deleting it frees the slot.
 * Grandfathered full-access accounts (plan="full", no paid subscription —
 * Jeff's own) are exempt so existing voices are never blocked or deleted.
 */
export const MAX_ACTIVE_CLONES = 1;
export const CLONE_CREATIONS_PER_DAY = 3;

export const CLONE_ATTESTATION_VERSION = "2026-12-23-v1";
export const CLONE_ATTESTATION_TEXT =
  "This is my own voice, or I have the speaker's documented permission to copy it. " +
  "I will not use the copy to impersonate any real person or public figure, or to deceive anyone. " +
  "I understand a clone found impersonating someone may be deleted without refund and my account may be closed for misuse.";

export function cloneLimitBlock(args: {
  existingClones: number;
  grandfatheredFullAccess: boolean;
}): string | null {
  if (args.grandfatheredFullAccess) return null;
  if (args.existingClones >= MAX_ACTIVE_CLONES)
    return "Creator includes 1 active voice clone, and you already have one. Delete your existing clone in My Voices first if you want to replace it — deleting frees the slot, and creation credits aren't refunded on delete.";
  return null;
}

export function cloneRateBlock(creationsToday: number): string | null {
  if (creationsToday >= CLONE_CREATIONS_PER_DAY)
    return `Voice cloning is limited to ${CLONE_CREATIONS_PER_DAY} creations a day. Try again tomorrow.`;
  return null;
}

/** Provider refused because the shared ElevenLabs voice slots are full. */
export function isCloneSlotFull(status: number, detail: string): boolean {
  if (status !== 400 && status !== 403 && status !== 422) return false;
  return /voice.*(limit|maximum|max|slot|quota)|maximum.*voice|too many voices|voice_limit/i.test(
    detail,
  );
}

export const CLONE_SLOT_FULL_MESSAGE =
  "Voice cloning is temporarily full — all clone slots are in use right now. You weren't charged any Vocalis credits for this attempt. Try again later, or contact support to join the waitlist.";
