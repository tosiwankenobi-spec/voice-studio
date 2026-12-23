-- Voice cloning fences (Jeff-approved paid plan step 4, 2026-12-23).
-- Attestation records are kept even after the clone is deleted (audit trail):
-- who attested, when, the exact wording/version, and which provider voice it
-- produced. Written ONLY by the server (service role) before the provider
-- clone is created; owners can read their own records.
-- Idempotent: safe to re-run.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.voice_clone_attestations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  speaker_name text NOT NULL,
  attestation_text text NOT NULL,
  attestation_version text NOT NULL,
  consent_path text,
  eleven_voice_id text,
  voice_row_id uuid,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'created', 'failed', 'deleted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS voice_clone_attestations_user_idx
  ON public.voice_clone_attestations (user_id, created_at DESC);

ALTER TABLE public.voice_clone_attestations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Own clone attestations readable" ON public.voice_clone_attestations;
CREATE POLICY "Own clone attestations readable"
  ON public.voice_clone_attestations FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Clone attestations service managed" ON public.voice_clone_attestations;
CREATE POLICY "Clone attestations service managed"
  ON public.voice_clone_attestations FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT SELECT ON public.voice_clone_attestations TO authenticated;
GRANT ALL ON public.voice_clone_attestations TO service_role;

NOTIFY pgrst, 'reload schema';
