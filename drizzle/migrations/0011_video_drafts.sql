CREATE TABLE public.video_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL DEFAULT auth.uid(),
 title text NOT NULL DEFAULT 'Untitled video' CHECK(length(btrim(title)) BETWEEN 1 AND 80),
 script text NOT NULL DEFAULT '',
 look text NOT NULL DEFAULT '',
 voice text NOT NULL DEFAULT 'Kore',
 scenes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(scenes)='array'),
 settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(settings)='object'),
 revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.video_drafts TO authenticated;
GRANT ALL ON public.video_drafts TO service_role;
ALTER TABLE public.video_drafts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own video drafts" ON public.video_drafts FOR ALL TO authenticated USING(auth.uid()=user_id) WITH CHECK(auth.uid()=user_id);
CREATE INDEX video_drafts_owner_updated ON public.video_drafts(user_id,updated_at DESC);
CREATE TRIGGER video_drafts_touch BEFORE UPDATE ON public.video_drafts FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();