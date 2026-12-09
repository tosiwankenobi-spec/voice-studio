CREATE TABLE public.series_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  intro_text text NOT NULL DEFAULT '' CHECK (char_length(intro_text) <= 80),
  outro_text text NOT NULL DEFAULT '' CHECK (char_length(outro_text) <= 80),
  captions text NOT NULL DEFAULT 'karaoke',
  format text NOT NULL DEFAULT '16:9' CHECK (format IN ('16:9','9:16','1:1')),
  look text NOT NULL DEFAULT '' CHECK (char_length(look) <= 300),
  voice_preset_id uuid REFERENCES public.voice_presets(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.series_templates TO authenticated;
GRANT ALL ON public.series_templates TO service_role;
ALTER TABLE public.series_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own series templates" ON public.series_templates FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id AND (voice_preset_id IS NULL OR EXISTS (SELECT 1 FROM public.voice_presets p WHERE p.id = voice_preset_id AND p.user_id = auth.uid())));
CREATE UNIQUE INDEX series_templates_user_name_idx ON public.series_templates (user_id, lower(btrim(name)));
CREATE TRIGGER series_templates_touch BEFORE UPDATE ON public.series_templates FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();