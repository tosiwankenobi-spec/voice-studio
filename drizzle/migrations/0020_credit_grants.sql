-- Credit top-up packs (Jeff-approved paid plan step 2, 2026-12-23).
-- Grants are written ONLY by the Stripe webhook (service role) after a paid
-- one-time Checkout session; the unique stripe_session_id makes webhook
-- retries idempotent. Owners can read their own grants (balance display)
-- but cannot insert/update/delete them — a user-writable grant would be
-- forgeable credits. remaining_credits is decremented server-side when a
-- spend exceeds the plan allowance (allowance first, then oldest-expiry
-- grant), so a monthly reset never refills pack credits. Deductions record
-- which grants funded which usage reservation so a provider-failure refund
-- restores exactly those credits.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.credit_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  credits integer NOT NULL CHECK (credits > 0),
  remaining_credits integer NOT NULL CHECK (remaining_credits >= 0 AND remaining_credits <= credits),
  pack_id text NOT NULL,
  stripe_session_id text NOT NULL UNIQUE,
  stripe_payment_intent_id text,
  amount_total integer NOT NULL,
  currency text NOT NULL DEFAULT 'CAD',
  environment text NOT NULL DEFAULT 'live',
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS credit_grants_user_idx
  ON public.credit_grants (user_id, expires_at);
CREATE INDEX IF NOT EXISTS credit_grants_payment_intent_idx
  ON public.credit_grants (stripe_payment_intent_id);

ALTER TABLE public.credit_grants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Own credit grants readable" ON public.credit_grants;
CREATE POLICY "Own credit grants readable"
  ON public.credit_grants FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Credit grants service managed" ON public.credit_grants;
CREATE POLICY "Credit grants service managed"
  ON public.credit_grants FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT SELECT ON public.credit_grants TO authenticated;
GRANT ALL ON public.credit_grants TO service_role;

CREATE TABLE IF NOT EXISTS public.credit_grant_deductions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  grant_id uuid NOT NULL REFERENCES public.credit_grants(id) ON DELETE CASCADE,
  usage_event_id uuid NOT NULL,
  credits integer NOT NULL CHECK (credits > 0),
  refunded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (usage_event_id, grant_id)
);

CREATE INDEX IF NOT EXISTS credit_grant_deductions_usage_idx
  ON public.credit_grant_deductions (usage_event_id);

ALTER TABLE public.credit_grant_deductions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Credit grant deductions service managed" ON public.credit_grant_deductions;
CREATE POLICY "Credit grant deductions service managed"
  ON public.credit_grant_deductions FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT ALL ON public.credit_grant_deductions TO service_role;

CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS touch_credit_grants_updated_at ON public.credit_grants;
CREATE TRIGGER touch_credit_grants_updated_at
BEFORE UPDATE ON public.credit_grants
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

NOTIFY pgrst, 'reload schema';
