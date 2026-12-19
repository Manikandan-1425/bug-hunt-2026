-- ============================================================================
-- BUG HUNT 2026 - Migration 006: Realtime Round Sync, Close Round & Auto-Close
-- ============================================================================
-- 1. Adds closed_at & close_reason to public.rounds so manual Close Round
--    immediately blocks further submissions while 00:00 auto-expiry cleanly
--    closes expired active rounds without reopening on page refresh.
-- 2. Enables Supabase Realtime (supabase_realtime publication) on public.rounds.
-- 3. Adds sync_expired_rounds() RPC and updates get_round_workspace,
--    save_team_answer, and submit_round_attempt.
-- 4. Preserves Round 1 = 30 min, Round 2 = 60 min, and all existing data.
-- ============================================================================

-- 1. Add tracking columns to public.rounds (additive, preserves existing rows)
ALTER TABLE public.rounds
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS close_reason text CHECK (close_reason IN ('manual', 'expired'));

-- Ensure Round 1 is 30 minutes (leave Round 2 at 60 minutes)
UPDATE public.rounds
SET duration_minutes = 30, updated_at = now()
WHERE id = 1 AND duration_minutes <> 30;

-- 2. Enable Supabase Realtime for public.rounds
ALTER TABLE public.rounds REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'rounds'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.rounds;
  END IF;
END $$;

-- 3. Server-side round expiry enforcement (safe for anon/authenticated: only closes
--    rounds whose ends_at has genuinely passed in PostgreSQL server time)
CREATE OR REPLACE FUNCTION public.sync_expired_rounds()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_closed_count integer := 0;
BEGIN
  UPDATE public.rounds
  SET
    status = 'completed',
    closed_at = COALESCE(closed_at, ends_at, now()),
    close_reason = COALESCE(close_reason, 'expired'),
    updated_at = now()
  WHERE status = 'active'
    AND ends_at IS NOT NULL
    AND ends_at <= now();

  GET DIAGNOSTICS v_closed_count = ROW_COUNT;
  RETURN v_closed_count;
END;
$$;

-- 4. Update get_round_workspace to sync expired rounds before returning workspace
CREATE OR REPLACE FUNCTION public.get_round_workspace(p_round_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_team public.teams;
  v_round public.rounds;
  v_submission public.round_submissions;
  v_questions jsonb;
  v_answers jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  PERFORM public.sync_expired_rounds();

  SELECT * INTO v_team FROM public.teams WHERE user_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team profile not found.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round not found.';
  END IF;

  SELECT * INTO v_submission
  FROM public.round_submissions
  WHERE team_uuid = v_team.id AND round_id = p_round_id;

  IF v_round.status = 'active'
     AND (v_round.ends_at IS NULL OR v_round.ends_at > now())
     AND NOT FOUND THEN
    INSERT INTO public.round_submissions (team_uuid, round_id, started_at, status)
    VALUES (v_team.id, p_round_id, now(), 'in_progress')
    RETURNING * INTO v_submission;
  END IF;

  -- Never expose challenge questions unless round is active or this team already submitted
  IF NOT (
    (v_round.status = 'active' AND (v_round.ends_at IS NULL OR v_round.ends_at > now()))
    OR v_submission.status = 'submitted'
  ) THEN
    RETURN jsonb_build_object(
      'round', to_jsonb(v_round),
      'submission', to_jsonb(v_submission),
      'questions', '[]'::jsonb,
      'answers', '{}'::jsonb
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', q.id,
        'round_id', q.round_id,
        'order_index', q.order_index,
        'title', q.title,
        'category', q.category,
        'difficulty', q.difficulty,
        'question_type', q.question_type,
        'prompt', q.prompt,
        'code_snippet', q.code_snippet,
        'language', q.language,
        'options', q.options,
        'points', q.points
      )
      ORDER BY q.order_index ASC, q.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_questions
  FROM public.questions q
  WHERE q.round_id = p_round_id;

  SELECT COALESCE(
    jsonb_object_agg(a.question_id::text, a.answer_text),
    '{}'::jsonb
  )
  INTO v_answers
  FROM public.team_answers a
  WHERE a.team_uuid = v_team.id AND a.round_id = p_round_id;

  RETURN jsonb_build_object(
    'round', to_jsonb(v_round),
    'submission', to_jsonb(v_submission),
    'questions', v_questions,
    'answers', v_answers
  );
END;
$$;

-- 5. Update save_team_answer to reject closed/expired rounds cleanly
CREATE OR REPLACE FUNCTION public.save_team_answer(
  p_round_id integer,
  p_question_id uuid,
  p_answer_text text
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_team public.teams;
  v_round public.rounds;
  v_sub public.round_submissions;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  PERFORM public.sync_expired_rounds();

  SELECT * INTO v_team FROM public.teams WHERE user_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team profile not found.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND OR v_round.status <> 'active' OR v_round.close_reason = 'manual' THEN
    RAISE EXCEPTION 'Round % is closed and no longer accepting answers.', p_round_id;
  END IF;

  IF v_round.ends_at IS NOT NULL AND v_now > (v_round.ends_at + interval '2 seconds') THEN
    RAISE EXCEPTION 'Round % time has expired.', p_round_id;
  END IF;

  SELECT * INTO v_sub
  FROM public.round_submissions
  WHERE team_uuid = v_team.id AND round_id = p_round_id;

  IF FOUND AND v_sub.status = 'submitted' THEN
    RAISE EXCEPTION 'Round % has already been submitted.', p_round_id;
  END IF;

  IF NOT FOUND THEN
    INSERT INTO public.round_submissions (team_uuid, round_id, started_at, status)
    VALUES (v_team.id, p_round_id, v_now, 'in_progress');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.questions WHERE id = p_question_id AND round_id = p_round_id
  ) THEN
    RAISE EXCEPTION 'Question does not belong to Round %.', p_round_id;
  END IF;

  INSERT INTO public.team_answers (team_uuid, round_id, question_id, answer_text, saved_at)
  VALUES (v_team.id, p_round_id, p_question_id, COALESCE(p_answer_text, ''), v_now)
  ON CONFLICT (team_uuid, question_id)
  DO UPDATE SET
    answer_text = EXCLUDED.answer_text,
    saved_at = v_now;

  RETURN v_now;
END;
$$;

-- 6. Update submit_round_attempt: manual Close Round immediately blocks new submissions;
--    00:00 expiry permits a 15-second auto-submit grace window for in-progress teams.
CREATE OR REPLACE FUNCTION public.submit_round_attempt(p_round_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_team public.teams;
  v_round public.rounds;
  v_sub public.round_submissions;
  v_score integer;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  PERFORM public.sync_expired_rounds();

  SELECT * INTO v_team FROM public.teams WHERE user_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team profile not found.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round not found.';
  END IF;

  SELECT * INTO v_sub
  FROM public.round_submissions
  WHERE team_uuid = v_team.id AND round_id = p_round_id
  FOR UPDATE;

  IF FOUND AND v_sub.status = 'submitted' THEN
    SELECT * INTO v_team FROM public.teams WHERE id = v_team.id;
    RETURN jsonb_build_object(
      'round_id', p_round_id,
      'score', v_sub.score,
      'total_score', v_team.total_score,
      'submitted_at', v_sub.submitted_at,
      'already_submitted', true
    );
  END IF;

  IF v_round.close_reason = 'manual' THEN
    RAISE EXCEPTION 'Round % has been closed by the administrator. Further submissions are blocked.', p_round_id;
  END IF;

  IF v_round.status NOT IN ('active', 'completed') THEN
    RAISE EXCEPTION 'Round % is not open for submission.', p_round_id;
  END IF;

  IF v_round.status = 'completed'
     AND (v_round.ends_at IS NULL OR v_now > (v_round.ends_at + interval '15 seconds')) THEN
    RAISE EXCEPTION 'Round % has ended and submissions are closed.', p_round_id;
  END IF;

  IF v_round.ends_at IS NOT NULL AND v_now > (v_round.ends_at + interval '15 seconds') THEN
    RAISE EXCEPTION 'Round % time has expired.', p_round_id;
  END IF;

  IF NOT FOUND THEN
    INSERT INTO public.round_submissions (team_uuid, round_id, started_at, submitted_at, status)
    VALUES (v_team.id, p_round_id, v_now, v_now, 'submitted')
    RETURNING * INTO v_sub;
  ELSE
    UPDATE public.round_submissions
    SET status = 'submitted', submitted_at = v_now
    WHERE id = v_sub.id;
  END IF;

  PERFORM set_config('bughunt.trusted_grading', 'on', true);
  v_score := public._grade_team_round(v_team.id, p_round_id);
  PERFORM set_config('bughunt.trusted_grading', 'off', true);

  SELECT * INTO v_team FROM public.teams WHERE id = v_team.id;

  RETURN jsonb_build_object(
    'round_id', p_round_id,
    'score', v_score,
    'total_score', v_team.total_score,
    'submitted_at', v_now,
    'already_submitted', false
  );
END;
$$;

-- 7. Strict RPC execution grants
REVOKE ALL ON FUNCTION public.sync_expired_rounds() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_expired_rounds() TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_round_workspace(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_round_workspace(integer) TO authenticated;

REVOKE ALL ON FUNCTION public.save_team_answer(integer, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_team_answer(integer, uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.submit_round_attempt(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_round_attempt(integer) TO authenticated;
