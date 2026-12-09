GRANT SELECT, INSERT, UPDATE, DELETE ON public.ad_projects, public.brand_kits TO authenticated;
GRANT ALL ON public.ad_projects, public.brand_kits TO service_role;
CREATE INDEX IF NOT EXISTS ad_projects_user_updated_idx ON public.ad_projects (user_id, updated_at DESC);
CREATE TABLE public.voice_presets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL DEFAULT auth.uid(),
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
 voice text NOT NULL CHECK (voice IN ('Kore','Puck','Charon','Fenrir','Aoede','Leda','Orus','Zephyr')),
 style text NOT NULL DEFAULT '' CHECK (length(style) <= 500),
 created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.voice_presets TO authenticated;
GRANT ALL ON public.voice_presets TO service_role;
ALTER TABLE public.voice_presets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own voice presets" ON public.voice_presets FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE UNIQUE INDEX voice_presets_user_name ON public.voice_presets (user_id, lower(btrim(name)));