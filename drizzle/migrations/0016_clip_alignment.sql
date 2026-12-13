-- Word-timed captions: ElevenLabs character alignment for generated clips/takes.
ALTER TABLE public.clips ADD COLUMN IF NOT EXISTS alignment jsonb;
ALTER TABLE public.script_takes ADD COLUMN IF NOT EXISTS alignment jsonb;
