CREATE TABLE public.review_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  media_id uuid NOT NULL REFERENCES public.media(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE DEFAULT encode(extensions.gen_random_bytes(24), 'hex'),
  title text NOT NULL DEFAULT 'Video review' CHECK (char_length(title) BETWEEN 1 AND 80),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_links_user_created_idx ON public.review_links (user_id, created_at DESC);
CREATE INDEX review_links_media_idx ON public.review_links (media_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.review_links TO authenticated;
ALTER TABLE public.review_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own review links" ON public.review_links FOR ALL TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.media m WHERE m.id = media_id AND m.user_id = (select auth.uid()) AND m.kind = 'video'));

CREATE TABLE public.review_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES public.review_links(id) ON DELETE CASCADE,
  author_name text NOT NULL CHECK (char_length(author_name) BETWEEN 1 AND 60),
  at_seconds numeric(8,2) NOT NULL CHECK (at_seconds >= 0 AND at_seconds <= 36000),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_comments_review_idx ON public.review_comments (review_id, at_seconds);
GRANT SELECT, UPDATE, DELETE ON public.review_comments TO authenticated;
ALTER TABLE public.review_comments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner reads review comments" ON public.review_comments FOR SELECT TO authenticated
  USING (review_id IN (SELECT id FROM public.review_links WHERE user_id = (select auth.uid())));
CREATE POLICY "Owner updates review comments" ON public.review_comments FOR UPDATE TO authenticated
  USING (review_id IN (SELECT id FROM public.review_links WHERE user_id = (select auth.uid())))
  WITH CHECK (review_id IN (SELECT id FROM public.review_links WHERE user_id = (select auth.uid())));
CREATE POLICY "Owner deletes review comments" ON public.review_comments FOR DELETE TO authenticated
  USING (review_id IN (SELECT id FROM public.review_links WHERE user_id = (select auth.uid())));