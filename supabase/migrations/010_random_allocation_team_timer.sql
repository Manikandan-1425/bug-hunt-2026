-- ============================================================================
-- BUG HUNT 2026 - Migration 010: Per-Team Random Allocation, Option Shuffling,
-- Per-Team Start Timer & Admin Attempt Review
-- ============================================================================
-- 1. Adds team_round_allocations table (persisted per-team randomized question
--    order and independently shuffled Round 1 MCQ options; zero correct_answer).
-- 2. Adds per-team attempt timing columns (attempt_ends_at, paused_at,
--    remaining_seconds) on public.round_submissions so timers start only when
--    a team clicks Start Round and survive page refresh/re-login cleanly.
-- 3. Preserves all existing teams, completed rounds, submissions, and answers.
-- 4. Adds admin_get_team_attempt_review RPC for Admin Console inspection.
-- ============================================================================

-- 1. Per-team attempt timer columns on public.round_submissions
ALTER TABLE public.round_submissions
  ADD COLUMN IF NOT EXISTS attempt_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS remaining_seconds integer;

ALTER TABLE public.round_submissions DROP CONSTRAINT IF EXISTS round_submissions_remaining_seconds_check;
ALTER TABLE public.round_submissions
  ADD CONSTRAINT round_submissions_remaining_seconds_check
  CHECK (remaining_seconds IS NULL OR (remaining_seconds >= 0 AND remaining_seconds <= 21600));

-- 2. Persisted randomized question allocations per team & round
CREATE TABLE IF NOT EXISTS public.team_round_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_uuid uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  round_id integer NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  order_index integer NOT NULL CHECK (order_index >= 1),
  shuffled_options jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (team_uuid, round_id, question_id),
  UNIQUE (team_uuid, round_id, order_index)
);

CREATE INDEX IF NOT EXISTS idx_team_round_allocations_lookup
  ON public.team_round_allocations (team_uuid, round_id, order_index);

ALTER TABLE public.team_round_allocations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Teams read own allocations" ON public.team_round_allocations;
CREATE POLICY "Teams read own allocations" ON public.team_round_allocations
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.teams t WHERE t.id = team_round_allocations.team_uuid AND t.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Admin manage allocations" ON public.team_round_allocations;
CREATE POLICY "Admin manage allocations" ON public.team_round_allocations
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

GRANT ALL ON TABLE public.team_round_allocations TO service_role;
REVOKE ALL ON TABLE public.team_round_allocations FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.team_round_allocations TO authenticated;

ALTER TABLE public.team_round_allocations REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'team_round_allocations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.team_round_allocations;
  END IF;
END $$;

-- 3. Internal JSONB option-shuffling helper (independent random order per team)
CREATE OR REPLACE FUNCTION public._shuffle_jsonb_array(p_arr jsonb)
RETURNS jsonb
LANGUAGE sql
VOLATILE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_arr IS NULL OR jsonb_typeof(p_arr) <> 'array' THEN p_arr
    ELSE COALESCE(
      (SELECT jsonb_agg(elem ORDER BY random()) FROM jsonb_array_elements(p_arr) AS elem),
      p_arr
    )
  END;
$$;

-- 4. Internal per-team randomized question allocator enforcing exact difficulty quotas:
--    Round 1: 20 MCQs (8 easy, 8 medium, 4 hard) + independent shuffled options
--    Round 2: 20 Output Prediction (6 easy, 8 medium, 6 hard)
CREATE OR REPLACE FUNCTION public._allocate_team_round_questions(
  p_team_uuid uuid,
  p_round_id integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing integer := 0;
  v_easy_quota integer;
  v_med_quota integer;
  v_hard_quota integer;
  v_total_quota integer;
  v_picked uuid[] := '{}';
  v_chunk uuid[];
  v_remaining integer;
BEGIN
  IF current_setting('bughunt.trusted_allocation', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Forbidden: _allocate_team_round_questions is internal-only.';
  END IF;

  SELECT COUNT(*) INTO v_existing
  FROM public.team_round_allocations
  WHERE team_uuid = p_team_uuid AND round_id = p_round_id;

  IF v_existing > 0 THEN
    RETURN;
  END IF;

  IF p_round_id = 1 THEN
    v_easy_quota := 8;
    v_med_quota := 8;
    v_hard_quota := 4;
    v_total_quota := 20;
  ELSE
    v_easy_quota := 6;
    v_med_quota := 8;
    v_hard_quota := 6;
    v_total_quota := 20;
  END IF;

  SELECT COALESCE(array_agg(id), '{}') INTO v_chunk
  FROM (
    SELECT id FROM public.questions
    WHERE round_id = p_round_id AND difficulty = 'easy'
    ORDER BY random()
    LIMIT v_easy_quota
  ) e;
  v_picked := v_picked || v_chunk;

  SELECT COALESCE(array_agg(id), '{}') INTO v_chunk
  FROM (
    SELECT id FROM public.questions
    WHERE round_id = p_round_id AND difficulty = 'medium' AND NOT (id = ANY(v_picked))
    ORDER BY random()
    LIMIT v_med_quota
  ) m;
  v_picked := v_picked || v_chunk;

  SELECT COALESCE(array_agg(id), '{}') INTO v_chunk
  FROM (
    SELECT id FROM public.questions
    WHERE round_id = p_round_id AND difficulty = 'hard' AND NOT (id = ANY(v_picked))
    ORDER BY random()
    LIMIT v_hard_quota
  ) h;
  v_picked := v_picked || v_chunk;

  -- If any difficulty bucket had fewer questions than its target, top up uniquely up to 20
  v_remaining := v_total_quota - COALESCE(array_length(v_picked, 1), 0);
  IF v_remaining > 0 THEN
    SELECT COALESCE(array_agg(id), '{}') INTO v_chunk
    FROM (
      SELECT id FROM public.questions
      WHERE round_id = p_round_id AND NOT (id = ANY(v_picked))
      ORDER BY random()
      LIMIT v_remaining
    ) extra;
    v_picked := v_picked || v_chunk;
  END IF;

  -- Persist randomized presentation order (and shuffled MCQ options) once per team & round
  INSERT INTO public.team_round_allocations (
    team_uuid, round_id, question_id, order_index, shuffled_options
  )
  SELECT
    p_team_uuid,
    p_round_id,
    q.id,
    ROW_NUMBER() OVER (ORDER BY random()),
    CASE
      WHEN q.question_type = 'mcq' THEN public._shuffle_jsonb_array(q.options)
      ELSE NULL
    END
  FROM public.questions q
  WHERE q.id = ANY(v_picked)
  ON CONFLICT (team_uuid, round_id, question_id) DO NOTHING;
END;
$$;

-- 5. Grade strictly against team's allocated questions (falling back only for legacy rows)
CREATE OR REPLACE FUNCTION public._grade_team_round(
  p_team_uuid uuid,
  p_round_id integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_round_max integer;
  v_raw_score integer := 0;
  v_capped_score integer := 0;
  v_other_score integer := 0;
  v_has_alloc boolean := false;
  v_q record;
  v_ans text;
  v_norm_user text;
  v_norm_expected text;
  v_correct boolean;
  v_pts integer;
BEGIN
  IF current_setting('bughunt.trusted_grading', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Forbidden: _grade_team_round can only be executed by trusted server-side functions.';
  END IF;

  SELECT max_score INTO v_round_max FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round % not found.', p_round_id;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.team_round_allocations
    WHERE team_uuid = p_team_uuid AND round_id = p_round_id
  ) INTO v_has_alloc;

  FOR v_q IN
    SELECT q.id, q.question_type, q.correct_answer, q.case_sensitive, q.points
    FROM public.questions q
    WHERE q.round_id = p_round_id
      AND (
        NOT v_has_alloc
        OR EXISTS (
          SELECT 1 FROM public.team_round_allocations a
          WHERE a.team_uuid = p_team_uuid
            AND a.round_id = p_round_id
            AND a.question_id = q.id
        )
      )
  LOOP
    SELECT answer_text INTO v_ans
    FROM public.team_answers
    WHERE team_uuid = p_team_uuid AND question_id = v_q.id;

    IF v_q.question_type = 'text' THEN
      v_norm_user := public._normalize_output_answer(v_ans);
      v_norm_expected := public._normalize_output_answer(v_q.correct_answer);
      IF v_norm_user = '' THEN
        v_correct := false;
      ELSIF v_q.case_sensitive THEN
        v_correct := (v_norm_user = v_norm_expected);
      ELSE
        v_correct := (lower(v_norm_user) = lower(v_norm_expected));
      END IF;
    ELSE
      v_norm_user := COALESCE(trim(v_ans), '');
      v_norm_expected := COALESCE(trim(v_q.correct_answer), '');
      IF v_norm_user = '' THEN
        v_correct := false;
      ELSIF v_q.case_sensitive THEN
        v_correct := (v_norm_user = v_norm_expected);
      ELSE
        v_correct := (lower(v_norm_user) = lower(v_norm_expected));
      END IF;
    END IF;

    v_pts := CASE WHEN v_correct THEN v_q.points ELSE 0 END;
    v_raw_score := v_raw_score + v_pts;

    UPDATE public.team_answers
    SET is_correct = v_correct, points_awarded = v_pts
    WHERE team_uuid = p_team_uuid AND question_id = v_q.id;
  END LOOP;

  IF p_round_id = 1 THEN
    SELECT round2_score INTO v_other_score FROM public.teams WHERE id = p_team_uuid;
  ELSE
    SELECT round1_score INTO v_other_score FROM public.teams WHERE id = p_team_uuid;
  END IF;

  v_capped_score := LEAST(v_round_max, v_raw_score, GREATEST(0, 140 - COALESCE(v_other_score, 0)));

  IF p_round_id = 1 THEN
    UPDATE public.teams
    SET round1_score = v_capped_score, updated_at = now()
    WHERE id = p_team_uuid;
  ELSE
    UPDATE public.teams
    SET round2_score = v_capped_score, updated_at = now()
    WHERE id = p_team_uuid;
  END IF;

  UPDATE public.round_submissions
  SET score = v_capped_score
  WHERE team_uuid = p_team_uuid AND round_id = p_round_id;

  RETURN v_capped_score;
END;
$$;

-- 6. Update sync_expired_rounds(): expires both server-deadline rounds AND
--    per-team expired attempts (attempt_ends_at <= now()) and auto-grades them
CREATE OR REPLACE FUNCTION public.sync_expired_rounds()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_closed_count integer := 0;
  v_now timestamptz := now();
  v_sub record;
BEGIN
  UPDATE public.rounds
  SET
    status = 'completed',
    closed_at = COALESCE(closed_at, ends_at, v_now),
    close_reason = COALESCE(close_reason, 'expired'),
    remaining_seconds = 0,
    paused_at = NULL,
    updated_at = v_now
  WHERE status = 'active'
    AND ends_at IS NOT NULL
    AND ends_at <= v_now;

  GET DIAGNOSTICS v_closed_count = ROW_COUNT;

  PERFORM set_config('bughunt.trusted_grading', 'on', true);

  -- Auto-submit attempts whose personal per-team deadline has expired
  FOR v_sub IN
    SELECT rs.id, rs.team_uuid, rs.round_id
    FROM public.round_submissions rs
    JOIN public.rounds r ON r.id = rs.round_id
    WHERE rs.status = 'in_progress'
      AND r.status = 'active'
      AND rs.attempt_ends_at IS NOT NULL
      AND (rs.attempt_ends_at + interval '2 seconds') <= v_now
    FOR UPDATE OF rs SKIP LOCKED
  LOOP
    UPDATE public.round_submissions
    SET
      status = 'submitted',
      submitted_at = v_now,
      remaining_seconds = 0,
      paused_at = NULL
    WHERE id = v_sub.id;

    PERFORM public._grade_team_round(v_sub.team_uuid, v_sub.round_id);
  END LOOP;

  -- Finalize any in_progress attempts whose round closed due to round-level ends_at
  FOR v_sub IN
    SELECT rs.id, rs.team_uuid, rs.round_id
    FROM public.round_submissions rs
    JOIN public.rounds r ON r.id = rs.round_id
    WHERE rs.status = 'in_progress'
      AND r.status = 'completed'
      AND r.close_reason = 'expired'
      AND r.ends_at IS NOT NULL
      AND (r.ends_at + interval '5 seconds') <= v_now
    FOR UPDATE OF rs SKIP LOCKED
  LOOP
    UPDATE public.round_submissions
    SET
      status = 'submitted',
      submitted_at = v_now,
      remaining_seconds = 0,
      paused_at = NULL
    WHERE id = v_sub.id;

    PERFORM public._grade_team_round(v_sub.team_uuid, v_sub.round_id);
  END LOOP;

  PERFORM set_config('bughunt.trusted_grading', 'off', true);

  RETURN v_closed_count;
END;
$$;

-- 7. Update Admin Start / Pause / Resume / Close Round for per-team timers
CREATE OR REPLACE FUNCTION public.admin_start_round(
  p_round_id integer,
  p_duration_minutes integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_duration integer;
  v_round public.rounds;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  SELECT duration_minutes INTO v_duration FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round % not found.', p_round_id;
  END IF;

  v_duration := GREATEST(1, LEAST(360, COALESCE(p_duration_minutes, v_duration)));

  -- Round stays open with per-team timers starting when each team clicks Start Round
  UPDATE public.rounds
  SET
    status = 'active',
    duration_minutes = v_duration,
    starts_at = v_now,
    ends_at = NULL,
    paused_at = NULL,
    remaining_seconds = v_duration * 60,
    closed_at = NULL,
    close_reason = NULL,
    updated_at = v_now
  WHERE id = p_round_id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_pause_round(p_round_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_round public.rounds;
  v_rem integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round % not found.', p_round_id;
  END IF;

  IF v_round.status <> 'active' THEN
    RETURN to_jsonb(v_round);
  END IF;

  IF v_round.ends_at IS NOT NULL THEN
    v_rem := GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_round.ends_at - v_now)))::integer);
  ELSE
    v_rem := COALESCE(v_round.remaining_seconds, v_round.duration_minutes * 60);
  END IF;

  -- Freeze every in-progress team's personal timer cleanly
  UPDATE public.round_submissions
  SET
    remaining_seconds = CASE
      WHEN attempt_ends_at IS NOT NULL
        THEN GREATEST(0, CEIL(EXTRACT(EPOCH FROM (attempt_ends_at - v_now)))::integer)
      ELSE COALESCE(remaining_seconds, v_round.duration_minutes * 60)
    END,
    paused_at = v_now,
    attempt_ends_at = NULL
  WHERE round_id = p_round_id
    AND status = 'in_progress';

  UPDATE public.rounds
  SET
    status = 'paused',
    paused_at = v_now,
    remaining_seconds = v_rem,
    ends_at = NULL,
    closed_at = NULL,
    close_reason = NULL,
    updated_at = v_now
  WHERE id = p_round_id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_resume_round(p_round_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_round public.rounds;
  v_rem integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round % not found.', p_round_id;
  END IF;

  IF v_round.status <> 'paused' THEN
    RETURN to_jsonb(v_round);
  END IF;

  v_rem := GREATEST(1, COALESCE(v_round.remaining_seconds, v_round.duration_minutes * 60));

  -- Restore every in-progress team's personal deadline from their frozen remaining_seconds
  UPDATE public.round_submissions
  SET
    attempt_ends_at = v_now + make_interval(secs => GREATEST(1, COALESCE(remaining_seconds, v_round.duration_minutes * 60))),
    paused_at = NULL
  WHERE round_id = p_round_id
    AND status = 'in_progress';

  UPDATE public.rounds
  SET
    status = 'active',
    paused_at = NULL,
    starts_at = COALESCE(v_round.starts_at, v_now),
    ends_at = CASE WHEN v_round.ends_at IS NOT NULL THEN v_now + make_interval(secs => v_rem) ELSE NULL END,
    remaining_seconds = v_rem,
    closed_at = NULL,
    close_reason = NULL,
    updated_at = v_now
  WHERE id = p_round_id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;

-- 8. Update get_round_workspace, save_team_answer, submit_round_attempt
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
  v_now timestamptz := now();
  v_has_alloc boolean := false;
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

  IF v_team.is_disabled THEN
    RAISE EXCEPTION 'Team access has been disabled by the administrator.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round not found.';
  END IF;

  SELECT * INTO v_submission
  FROM public.round_submissions
  WHERE team_uuid = v_team.id AND round_id = p_round_id
  FOR UPDATE;

  IF v_round.status = 'active'
     AND (v_round.ends_at IS NULL OR v_round.ends_at > v_now)
     AND NOT FOUND THEN
    INSERT INTO public.round_submissions (
      team_uuid, round_id, started_at, attempt_ends_at, remaining_seconds, status
    )
    VALUES (
      v_team.id,
      p_round_id,
      v_now,
      v_now + make_interval(mins => v_round.duration_minutes),
      v_round.duration_minutes * 60,
      'in_progress'
    )
    RETURNING * INTO v_submission;
  ELSIF FOUND
        AND v_submission.status = 'in_progress'
        AND v_round.status = 'active'
        AND v_submission.attempt_ends_at IS NULL THEN
    UPDATE public.round_submissions
    SET
      attempt_ends_at = v_now + make_interval(secs => GREATEST(1, COALESCE(remaining_seconds, v_round.duration_minutes * 60))),
      paused_at = NULL
    WHERE id = v_submission.id
    RETURNING * INTO v_submission;
  END IF;

  IF v_round.status = 'active'
     AND v_submission.id IS NOT NULL
     AND v_submission.status = 'in_progress'
     AND NOT COALESCE(v_submission.is_locked, false) THEN
    PERFORM set_config('bughunt.trusted_allocation', 'on', true);
    PERFORM public._allocate_team_round_questions(v_team.id, p_round_id);
    PERFORM set_config('bughunt.trusted_allocation', 'off', true);
  END IF;

  -- Never expose challenge questions unless attempt is active/paused or already submitted
  IF NOT (
    (v_round.status = 'active'
     AND (v_round.ends_at IS NULL OR v_round.ends_at > v_now)
     AND (v_submission.attempt_ends_at IS NULL OR v_submission.attempt_ends_at > v_now)
     AND NOT COALESCE(v_submission.is_locked, false))
    OR v_submission.status = 'submitted'
    OR (v_round.status = 'paused' AND v_submission.id IS NOT NULL)
  ) THEN
    RETURN jsonb_build_object(
      'round', to_jsonb(v_round),
      'submission', to_jsonb(v_submission),
      'questions', '[]'::jsonb,
      'answers', '{}'::jsonb
    );
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.team_round_allocations
    WHERE team_uuid = v_team.id AND round_id = p_round_id
  ) INTO v_has_alloc;

  IF v_has_alloc THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', q.id,
          'round_id', q.round_id,
          'order_index', a.order_index,
          'title', q.title,
          'category', q.category,
          'difficulty', q.difficulty,
          'question_type', q.question_type,
          'prompt', q.prompt,
          'code_snippet', q.code_snippet,
          'language', q.language,
          'options', COALESCE(a.shuffled_options, q.options),
          'points', q.points
        )
        ORDER BY a.order_index ASC
      ),
      '[]'::jsonb
    )
    INTO v_questions
    FROM public.team_round_allocations a
    JOIN public.questions q ON q.id = a.question_id
    WHERE a.team_uuid = v_team.id AND a.round_id = p_round_id;
  ELSE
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
  END IF;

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
  v_has_alloc boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  PERFORM public.sync_expired_rounds();

  SELECT * INTO v_team FROM public.teams WHERE user_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team profile not found.';
  END IF;

  IF v_team.is_disabled THEN
    RAISE EXCEPTION 'Team access has been disabled by the administrator.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round not found.';
  END IF;

  IF v_round.status = 'paused' THEN
    RAISE EXCEPTION 'Round % is paused by the administrator. Saving is temporarily disabled.', p_round_id;
  END IF;

  IF v_round.status <> 'active' OR v_round.close_reason IN ('manual', 'ended') THEN
    RAISE EXCEPTION 'Round % is closed and no longer accepting answers.', p_round_id;
  END IF;

  IF v_round.ends_at IS NOT NULL AND v_now > (v_round.ends_at + interval '2 seconds') THEN
    RAISE EXCEPTION 'Round % time has expired.', p_round_id;
  END IF;

  SELECT * INTO v_sub
  FROM public.round_submissions
  WHERE team_uuid = v_team.id AND round_id = p_round_id;

  IF FOUND AND v_sub.is_locked THEN
    RAISE EXCEPTION 'Attempt is locked due to policy violations.';
  END IF;

  IF FOUND AND v_sub.status = 'submitted' THEN
    RAISE EXCEPTION 'Round % has already been submitted.', p_round_id;
  END IF;

  IF FOUND AND v_sub.attempt_ends_at IS NOT NULL AND v_now > (v_sub.attempt_ends_at + interval '2 seconds') THEN
    RAISE EXCEPTION 'Your attempt timer for Round % has expired.', p_round_id;
  END IF;

  IF NOT FOUND THEN
    INSERT INTO public.round_submissions (
      team_uuid, round_id, started_at, attempt_ends_at, remaining_seconds, status
    )
    VALUES (
      v_team.id,
      p_round_id,
      v_now,
      v_now + make_interval(mins => v_round.duration_minutes),
      v_round.duration_minutes * 60,
      'in_progress'
    );
    PERFORM set_config('bughunt.trusted_allocation', 'on', true);
    PERFORM public._allocate_team_round_questions(v_team.id, p_round_id);
    PERFORM set_config('bughunt.trusted_allocation', 'off', true);
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.team_round_allocations
    WHERE team_uuid = v_team.id AND round_id = p_round_id
  ) INTO v_has_alloc;

  IF v_has_alloc THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.team_round_allocations
      WHERE team_uuid = v_team.id AND round_id = p_round_id AND question_id = p_question_id
    ) THEN
      RAISE EXCEPTION 'Question is not allocated to your team in Round %.', p_round_id;
    END IF;
  ELSIF NOT EXISTS (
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

  IF v_team.is_disabled THEN
    RAISE EXCEPTION 'Team access has been disabled by the administrator.';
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

  IF FOUND AND v_sub.is_locked THEN
    RAISE EXCEPTION 'Attempt is locked.';
  END IF;

  IF v_round.status = 'paused' THEN
    RAISE EXCEPTION 'Round % is paused. Wait for the administrator to resume before submitting.', p_round_id;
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

  IF FOUND AND v_sub.attempt_ends_at IS NOT NULL AND v_now > (v_sub.attempt_ends_at + interval '15 seconds') THEN
    RAISE EXCEPTION 'Your attempt timer for Round % has expired.', p_round_id;
  END IF;

  IF NOT FOUND THEN
    INSERT INTO public.round_submissions (team_uuid, round_id, started_at, submitted_at, remaining_seconds, status)
    VALUES (v_team.id, p_round_id, v_now, v_now, 0, 'submitted')
    RETURNING * INTO v_sub;
    PERFORM set_config('bughunt.trusted_allocation', 'on', true);
    PERFORM public._allocate_team_round_questions(v_team.id, p_round_id);
    PERFORM set_config('bughunt.trusted_allocation', 'off', true);
  ELSE
    UPDATE public.round_submissions
    SET status = 'submitted', submitted_at = v_now, remaining_seconds = 0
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

-- 9. Admin Attempt & Allocated Questions Review RPC (Admin Only)
CREATE OR REPLACE FUNCTION public.admin_get_team_attempt_review(
  p_team_uuid uuid,
  p_round_id integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_team public.teams;
  v_round public.rounds;
  v_sub public.round_submissions;
  v_has_alloc boolean := false;
  v_items jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  SELECT * INTO v_team FROM public.teams WHERE id = p_team_uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team not found.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round not found.';
  END IF;

  SELECT * INTO v_sub
  FROM public.round_submissions
  WHERE team_uuid = p_team_uuid AND round_id = p_round_id;

  SELECT EXISTS (
    SELECT 1 FROM public.team_round_allocations
    WHERE team_uuid = p_team_uuid AND round_id = p_round_id
  ) INTO v_has_alloc;

  IF v_has_alloc THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'order_index', a.order_index,
          'question_id', q.id,
          'title', q.title,
          'category', q.category,
          'difficulty', q.difficulty,
          'question_type', q.question_type,
          'language', q.language,
          'points', q.points,
          'options', COALESCE(a.shuffled_options, q.options),
          'correct_answer', q.correct_answer,
          'team_answer', COALESCE(ta.answer_text, ''),
          'is_correct', ta.is_correct,
          'points_awarded', COALESCE(ta.points_awarded, 0)
        )
        ORDER BY a.order_index ASC
      ),
      '[]'::jsonb
    )
    INTO v_items
    FROM public.team_round_allocations a
    JOIN public.questions q ON q.id = a.question_id
    LEFT JOIN public.team_answers ta
      ON ta.team_uuid = p_team_uuid AND ta.question_id = q.id
    WHERE a.team_uuid = p_team_uuid AND a.round_id = p_round_id;
  ELSE
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'order_index', q.order_index,
          'question_id', q.id,
          'title', q.title,
          'category', q.category,
          'difficulty', q.difficulty,
          'question_type', q.question_type,
          'language', q.language,
          'points', q.points,
          'options', q.options,
          'correct_answer', q.correct_answer,
          'team_answer', COALESCE(ta.answer_text, ''),
          'is_correct', ta.is_correct,
          'points_awarded', COALESCE(ta.points_awarded, 0)
        )
        ORDER BY q.order_index ASC, q.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_items
    FROM public.questions q
    LEFT JOIN public.team_answers ta
      ON ta.team_uuid = p_team_uuid AND ta.question_id = q.id
    WHERE q.round_id = p_round_id;
  END IF;

  RETURN jsonb_build_object(
    'team', to_jsonb(v_team) - 'auth_email' - 'user_id',
    'round', to_jsonb(v_round),
    'submission', to_jsonb(v_sub),
    'allocated_count', CASE WHEN v_has_alloc THEN jsonb_array_length(v_items) ELSE 0 END,
    'items', v_items
  );
END;
$$;

-- Strict RPC Privileges
REVOKE ALL ON FUNCTION public._shuffle_jsonb_array(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._allocate_team_round_questions(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._grade_team_round(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_expired_rounds() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_start_round(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_pause_round(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_resume_round(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_round_workspace(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_team_answer(integer, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_round_attempt(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_get_team_attempt_review(uuid, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.sync_expired_rounds() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_round_workspace(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_team_answer(integer, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_round_attempt(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_start_round(integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_pause_round(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_resume_round(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_team_attempt_review(uuid, integer) TO authenticated;
