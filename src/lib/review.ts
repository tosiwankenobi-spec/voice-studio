import { z } from "zod";

/** Review links carry only a random 48-character hex code. */
export const reviewTokenSchema = z.string().regex(/^[0-9a-f]{48}$/, "This review link isn't valid.");

export const reviewCommentSchema = z.object({
  token: reviewTokenSchema,
  name: z.string().trim().min(1, "Add your name.").max(60, "Keep your name under 60 characters."),
  at: z.number().finite().min(0).max(36000),
  body: z.string().trim().min(1, "Write a comment first.").max(1000, "Keep comments under 1,000 characters."),
});
export type ReviewCommentInput = z.infer<typeof reviewCommentSchema>;

/** 75.4 → "1:15", 3725 → "1:02:05". */
export function formatTimestamp(seconds: number) {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

/** Clamps a requested moment to the video length (rounded to 0.01 s). */
export function clampMoment(at: number, duration: number) {
  const max = Number.isFinite(duration) && duration > 0 ? duration : 36000;
  return Math.round(Math.min(Math.max(0, Number.isFinite(at) ? at : 0), max) * 100) / 100;
}

export function reviewPath(token: string) {
  return `/review/${token}`;
}
