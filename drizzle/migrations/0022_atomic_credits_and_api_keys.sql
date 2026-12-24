-- Stress-test batch 2 (2026-12-24): atomic credit-pack deduction/refund and
-- atomic per-key API-key updates. Idempotent: safe to re-run.
--
-- Before this, pack deduction wrote remaining_credits from a stale read
-- (remaining - allocation), so two concurrent generations could both pass
-- the balance guard and deduct only once between them. The RPCs below do
-- the decrement, the guard, and the deduction record in one statement /
-- transaction, so concurrent spends serialize on the grant row and the
-- balance can never go negative or be spent twice.
--
-- API keys live as a JSON list in one video_drafts marker row. Whole-list
-- read-modify-write let an in-flight request's last-used stamp resurrect a
-- just-revoked key (and a create drop a concurrent revoke). These RPCs
-- patch/prepend a single key inside the row under a per-user advisory
-- lock, so mutations serialize and never overwrite each other.

-- 1) Atomic pack deduction: decrement + deduction row, all or nothing.
CREATE OR REPLACE FUNCTION public.deduct_credit_grant(
  p_user_id uuid,
  p_grant_id uuid,
  p_usage_event_id uuid,
  p_credits integer
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  updated integer;
BEGIN
  IF p_credits IS NULL OR p_credits <= 0 THEN
    RETURN false;
  END IF;
  UPDATE public.credit_grants
     SET remaining_credits = remaining_credits - p_credits
   WHERE id = p_grant_id
     AND user_id = p_user_id
     AND remaining_credits >= p_credits
     AND revoked_at IS NULL
     AND expires_at > now();
  GET DIAGNOSTICS updated = ROW_COUNT;
  IF updated = 0 THEN
    RETURN false;
  END IF;
  INSERT INTO public.credit_grant_deductions
    (user_id, grant_id, usage_event_id, credits)
  VALUES (p_user_id, p_grant_id, p_usage_event_id, p_credits);
  RETURN true;
END;
$$;

-- 2) Atomic pack refund: claim the deduction exactly once (refunded_at
-- guard inside the same transaction) and restore, capped at grant size.
CREATE OR REPLACE FUNCTION public.refund_credit_grant_deduction(
  p_user_id uuid,
  p_deduction_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d record;
BEGIN
  UPDATE public.credit_grant_deductions
     SET refunded_at = now()
   WHERE id = p_deduction_id
     AND user_id = p_user_id
     AND refunded_at IS NULL
  RETURNING grant_id, credits INTO d;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.credit_grants
     SET remaining_credits = LEAST(credits, remaining_credits + d.credits)
   WHERE id = d.grant_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_credit_grant(uuid, uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_credit_grant(uuid, uuid, uuid, integer)
  TO service_role;
REVOKE ALL ON FUNCTION public.refund_credit_grant_deduction(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_credit_grant_deduction(uuid, uuid)
  TO service_role;

-- 3) Atomic per-key patch (revoke / last-used stamp). Only revokedAt and
-- lastUsedAt may be patched; a revoke only lands on a still-active key,
-- so the return value says whether this call changed anything.
CREATE OR REPLACE FUNCTION public.patch_api_key(
  p_row_id uuid,
  p_user_id uuid,
  p_key_id text,
  p_patch jsonb
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  clean_patch jsonb;
  updated integer;
BEGIN
  -- Authenticated callers may only touch their own keys; the service role
  -- (auth.uid() IS NULL) acts for the key owner it already authenticated.
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RETURN false;
  END IF;
  clean_patch := '{}'::jsonb;
  IF p_patch ? 'revokedAt' THEN
    clean_patch := clean_patch || jsonb_build_object('revokedAt', p_patch -> 'revokedAt');
  END IF;
  IF p_patch ? 'lastUsedAt' THEN
    clean_patch := clean_patch || jsonb_build_object('lastUsedAt', p_patch -> 'lastUsedAt');
  END IF;
  IF clean_patch = '{}'::jsonb THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('apikeys:' || p_user_id::text, 0));
  UPDATE public.video_drafts vd
     SET scenes = jsonb_build_array(
           jsonb_set(
             vd.scenes -> 0,
             '{keys}',
             COALESCE((
               SELECT jsonb_agg(
                        CASE
                          WHEN elem ->> 'id' = p_key_id
                           AND NOT (clean_patch ? 'revokedAt'
                                    AND elem ->> 'revokedAt' IS NOT NULL)
                          THEN elem || clean_patch
                          ELSE elem
                        END
                        ORDER BY ord)
                 FROM jsonb_array_elements(vd.scenes -> 0 -> 'keys')
                      WITH ORDINALITY AS t(elem, ord)
             ), '[]'::jsonb)
           )
         ),
         updated_at = now()
   WHERE vd.id = p_row_id
     AND vd.user_id = p_user_id
     AND vd.look = '__apikeys__'
     AND EXISTS (
           SELECT 1
             FROM jsonb_array_elements(vd.scenes -> 0 -> 'keys') AS e(elem)
            WHERE e.elem ->> 'id' = p_key_id
              AND NOT (clean_patch ? 'revokedAt'
                       AND e.elem ->> 'revokedAt' IS NOT NULL)
         );
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated > 0;
END;
$$;

-- 4) Atomic key creation: prepend one record (creating the marker row if
-- needed) under the same per-user lock, enforcing the active-key cap on
-- the current row contents. Returns 'ok' or 'limit'.
CREATE OR REPLACE FUNCTION public.prepend_api_key(
  p_user_id uuid,
  p_record jsonb,
  p_max_active integer,
  p_max_stored integer
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  row_id uuid;
  current_keys jsonb;
  active_count integer;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RETURN 'limit';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('apikeys:' || p_user_id::text, 0));
  SELECT id, COALESCE(scenes -> 0 -> 'keys', '[]'::jsonb)
    INTO row_id, current_keys
    FROM public.video_drafts
   WHERE user_id = p_user_id AND look = '__apikeys__'
   ORDER BY updated_at DESC
   LIMIT 1
   FOR UPDATE;
  IF row_id IS NULL THEN
    INSERT INTO public.video_drafts
      (user_id, title, script, voice, look, scenes, settings)
    VALUES
      (p_user_id, 'API keys', '', '', '__apikeys__',
       jsonb_build_array(jsonb_build_object('v', 1, 'keys', jsonb_build_array(p_record))),
       '{}'::jsonb);
    RETURN 'ok';
  END IF;
  SELECT count(*) INTO active_count
    FROM jsonb_array_elements(current_keys) AS e(elem)
   WHERE e.elem ->> 'revokedAt' IS NULL;
  IF active_count >= p_max_active THEN
    RETURN 'limit';
  END IF;
  UPDATE public.video_drafts
     SET scenes = jsonb_build_array(jsonb_build_object(
           'v', 1,
           'keys', COALESCE((
             SELECT jsonb_agg(elem ORDER BY ord)
               FROM (
                 SELECT p_record AS elem, 0 AS ord
                 UNION ALL
                 SELECT e.elem, e.ord
                   FROM jsonb_array_elements(current_keys)
                        WITH ORDINALITY AS e(elem, ord)
               ) merged
              WHERE ord <= p_max_stored - 1
           ), jsonb_build_array(p_record))
         )),
         updated_at = now()
   WHERE id = row_id AND user_id = p_user_id;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.patch_api_key(uuid, uuid, text, jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.patch_api_key(uuid, uuid, text, jsonb)
  TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.prepend_api_key(uuid, jsonb, integer, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prepend_api_key(uuid, jsonb, integer, integer)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
