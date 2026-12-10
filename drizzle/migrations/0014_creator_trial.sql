CREATE TABLE public.account_plans (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'trial' CHECK (plan IN ('trial','full')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own plan readable" ON public.account_plans FOR SELECT TO authenticated USING (auth.uid() = user_id);
GRANT SELECT ON public.account_plans TO authenticated;

INSERT INTO public.account_plans (user_id, plan) SELECT id, 'full' FROM auth.users ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.start_creator_trial() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.account_plans (user_id, plan) VALUES (NEW.id, 'trial') ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.start_creator_trial() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER on_auth_user_created_trial AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.start_creator_trial();