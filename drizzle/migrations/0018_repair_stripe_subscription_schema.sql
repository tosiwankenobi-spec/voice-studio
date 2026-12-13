-- Repair: make the live subscriptions/account_plans schema match what the
-- Stripe checkout, usage gating, and webhook code expect. Idempotent: safe to
-- run whether migrations 0014/0016/0017 were fully applied, partially applied,
-- or applied with guards that skipped pieces. Choose Creator failed with
-- "Couldn't check your subscription" because the live table had drifted.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- account_plans -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.account_plans (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'trial' CHECK (plan IN ('trial','full')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_plans
  ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'trial',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS stripe_customer_id text,
  ADD COLUMN IF NOT EXISTS stripe_subscription_id text,
  ADD COLUMN IF NOT EXISTS stripe_status text,
  ADD COLUMN IF NOT EXISTS stripe_current_period_end timestamptz;
ALTER TABLE public.account_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own plan readable" ON public.account_plans;
CREATE POLICY "Own plan readable" ON public.account_plans
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Payment service can manage account plans" ON public.account_plans;
CREATE POLICY "Payment service can manage account plans" ON public.account_plans
  FOR ALL TO service_role USING (true) WITH CHECK (true);
GRANT SELECT ON public.account_plans TO authenticated;
GRANT ALL ON public.account_plans TO service_role;

-- subscriptions -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  provider text NOT NULL DEFAULT 'stripe',
  paddle_subscription_id text,
  paddle_customer_id text,
  stripe_subscription_id text,
  stripe_customer_id text,
  product_id text NOT NULL DEFAULT 'creator_plan',
  price_id text NOT NULL DEFAULT 'creator_monthly',
  status text NOT NULL DEFAULT 'active',
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  environment text NOT NULL DEFAULT 'live',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS user_id uuid,
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'stripe',
  ADD COLUMN IF NOT EXISTS paddle_subscription_id text,
  ADD COLUMN IF NOT EXISTS paddle_customer_id text,
  ADD COLUMN IF NOT EXISTS stripe_subscription_id text,
  ADD COLUMN IF NOT EXISTS stripe_customer_id text,
  ADD COLUMN IF NOT EXISTS product_id text NOT NULL DEFAULT 'creator_plan',
  ADD COLUMN IF NOT EXISTS price_id text NOT NULL DEFAULT 'creator_monthly',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS current_period_start timestamptz,
  ADD COLUMN IF NOT EXISTS current_period_end timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS environment text NOT NULL DEFAULT 'live',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Backfill/defaults for rows created before these columns existed.
UPDATE public.subscriptions SET id = gen_random_uuid() WHERE id IS NULL;
UPDATE public.subscriptions SET provider = 'stripe' WHERE provider IS NULL;
UPDATE public.subscriptions SET status = 'active' WHERE status IS NULL;
UPDATE public.subscriptions SET environment = 'live' WHERE environment IS NULL;
UPDATE public.subscriptions SET cancel_at_period_end = false WHERE cancel_at_period_end IS NULL;
UPDATE public.subscriptions SET created_at = now() WHERE created_at IS NULL;
UPDATE public.subscriptions SET updated_at = now() WHERE updated_at IS NULL;

ALTER TABLE public.subscriptions
  ALTER COLUMN id SET DEFAULT gen_random_uuid(),
  ALTER COLUMN provider SET DEFAULT 'stripe',
  ALTER COLUMN status SET DEFAULT 'active',
  ALTER COLUMN environment SET DEFAULT 'live',
  ALTER COLUMN cancel_at_period_end SET DEFAULT false,
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN updated_at SET DEFAULT now(),
  ALTER COLUMN paddle_subscription_id DROP NOT NULL,
  ALTER COLUMN paddle_customer_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.subscriptions'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE public.subscriptions ADD PRIMARY KEY (id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.subscriptions WHERE user_id IS NULL) THEN
    ALTER TABLE public.subscriptions ALTER COLUMN user_id SET NOT NULL;
  END IF;
END $$;

-- Full unique index so the Stripe webhook upsert (onConflict
-- stripe_subscription_id) works; multiple NULLs are still allowed.
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_stripe_subscription_id_uidx
  ON public.subscriptions (stripe_subscription_id);
CREATE INDEX IF NOT EXISTS subscriptions_user_created_idx
  ON public.subscriptions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS subscriptions_user_environment_created_idx
  ON public.subscriptions (user_id, environment, created_at DESC);
CREATE INDEX IF NOT EXISTS subscriptions_stripe_customer_idx
  ON public.subscriptions (stripe_customer_id);

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Customers can view own subscriptions" ON public.subscriptions;
CREATE POLICY "Customers can view own subscriptions"
  ON public.subscriptions FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));
DROP POLICY IF EXISTS "Payment service can manage subscriptions" ON public.subscriptions;
CREATE POLICY "Payment service can manage subscriptions"
  ON public.subscriptions FOR ALL TO service_role
  USING (true) WITH CHECK (true);
GRANT SELECT ON public.subscriptions TO authenticated;
GRANT ALL ON public.subscriptions TO service_role;

CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS touch_subscriptions_updated_at ON public.subscriptions;
CREATE TRIGGER touch_subscriptions_updated_at
BEFORE UPDATE ON public.subscriptions
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

NOTIFY pgrst, 'reload schema';
