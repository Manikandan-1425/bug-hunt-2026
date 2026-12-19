-- ============================================================================
-- BUG HUNT 2026 - Migration 008: Full Realtime Sync, Pause/Resume, End Round,
-- Tab-Switching Violations & Penalties, Team Disable/Revoke, Live Leaderboard
-- ============================================================================
-- 1. Preserves all existing registered teams, rounds, questions, and scores.
-- 2. Adds paused_at / remaining_seconds & 'ended' close_reason to public.rounds.
-- 3. Adds is_disabled / disabled_at / disabled_reason / violation_penalty to
--    public.teams and updates total_score formula cleanly.
-- 4. Adds violation_count, penalty_applied, is_locked, locked_reason,
--    last_violation_at to public.round_submissions + public.tab_violations table.
-- 5. Adds non-PII public.leaderboard_signals table + trigger for instant anon &
--    authenticated leaderboard updates via Supabase Realtime.
-- 6. Enables Supabase Realtime on rounds, announcements, teams, round_submissions,
--    tab_violations, and leaderboard_signals.
-- 7. Adds server-side RPCs for Start/Pause/Resume/Close/End Round, Disable Team,
--    Tab Violation recording (warning -> -5 penalty -> 3rd strike lock), and
--    Admin Violation Overrides.
-- ============================================================================

-- 1. Round pause/resume tracking columns
ALTER TABLE public.rounds
  ADD COLUMN IF NOT EXISTS paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS remaining_seconds integer;

ALTER TABLE public.rounds DROP CONSTRAINT IF EXISTS rounds_remaining_seconds_check;
ALTER TABLE public.rounds
  ADD CONSTRAINT rounds_remaining_seconds_check
  CHECK (remaining_seconds IS NULL OR (remaining_seconds >= 0 AND remaining_seconds <= 21600));

ALTER TABLE public.rounds DROP CONSTRAINT IF EXISTS rounds_close_reason_check;
ALTER TABLE public.rounds
  ADD CONSTRAINT rounds_close_reason_check
  CHECK (close_reason IN ('manual', 'ended', 'expired'));

-- 2. Team disable & violation penalty tracking (preserves existing team rows)
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS is_disabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS disabled_at timestamptz,
  ADD COLUMN IF NOT EXISTS disabled_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS violation_penalty integer NOT NULL DEFAULT 0;

ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_violation_penalty_check;
ALTER TABLE public.teams
  ADD CONSTRAINT teams_violation_penalty_check
  CHECK (violation_penalty >= 0 AND violation_penalty <= 140);

ALTER TABLE public.teams DROP COLUMN IF EXISTS total_score;
ALTER TABLE public.teams
  ADD COLUMN total_score integer GENERATED ALWAYS AS (
    LEAST(140, GREATEST(0, round1_score + round2_score + manual_adjustment - violation_penalty))
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_teams_total_score ON public.teams (total_score DESC, created_at ASC);

-- 3. Round submission violation & lock tracking
ALTER TABLE public.round_submissions
  ADD COLUMN IF NOT EXISTS violation_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS penalty_applied integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_locked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS locked_reason text,
  ADD COLUMN IF NOT EXISTS last_violation_at timestamptz;

ALTER TABLE public.round_submissions DROP CONSTRAINT IF EXISTS round_submissions_violation_count_check;
ALTER TABLE public.round_submissions
  ADD CONSTRAINT round_submissions_violation_count_check CHECK (violation_count >= 0);

ALTER TABLE public.round_submissions DROP CONSTRAINT IF EXISTS round_submissions_penalty_applied_check;
ALTER TABLE public.round_submissions
  ADD CONSTRAINT round_submissions_penalty_applied_check CHECK (penalty_applied >= 0 AND penalty_applied <= 140);

-- 4. Tab-switching violation log table (live feed for Admin Console & own team)
CREATE TABLE IF NOT EXISTS public.tab_violations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_uuid uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  round_id integer NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  violation_number integer NOT NULL,
  penalty_marks integer NOT NULL DEFAULT 0,
  reason text NOT NULL DEFAULT 'Tab switch / window focus loss',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tab_violations_team_round
  ON public.tab_violations (team_uuid, round_id, created_at DESC);

ALTER TABLE public.tab_violations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Teams read own violations" ON public.tab_violations;
CREATE POLICY "Teams read own violations" ON public.tab_violations
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.teams t WHERE t.id = tab_violations.team_uuid AND t.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Admin manage violations" ON public.tab_violations;
CREATE POLICY "Admin manage violations" ON public.tab_violations
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

GRANT ALL ON TABLE public.tab_violations TO service_role;
REVOKE ALL ON TABLE public.tab_violations FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tab_violations TO authenticated;

-- 5. Non-PII public leaderboard Realtime signal table
CREATE TABLE IF NOT EXISTS public.leaderboard_signals (
  id integer PRIMARY KEY CHECK (id = 1),
  version bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.leaderboard_signals (id, version, updated_at)
VALUES (1, 1, now())
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.leaderboard_signals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read leaderboard signals" ON public.leaderboard_signals;
CREATE POLICY "Public read leaderboard signals" ON public.leaderboard_signals
  FOR SELECT TO anon, authenticated
  USING (true);

GRANT ALL ON TABLE public.leaderboard_signals TO service_role;
REVOKE ALL ON TABLE public.leaderboard_signals FROM PUBLIC;
GRANT SELECT ON TABLE public.leaderboard_signals TO anon, authenticated;

CREATE OR REPLACE FUNCTION public._bump_leaderboard_signal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.leaderboard_signals
  SET version = version + 1, updated_at = now()
  WHERE id = 1;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_bump_leaderboard_on_teams ON public.teams;
CREATE TRIGGER trg_bump_leaderboard_on_teams
  AFTER INSERT OR UPDATE OR DELETE ON public.teams
  FOR EACH STATEMENT EXECUTE FUNCTION public._bump_leaderboard_signal();

DROP TRIGGER IF EXISTS trg_bump_leaderboard_on_submissions ON public.round_submissions;
CREATE TRIGGER trg_bump_leaderboard_on_submissions
  AFTER INSERT OR UPDATE OR DELETE ON public.round_submissions
  FOR EACH STATEMENT EXECUTE FUNCTION public._bump_leaderboard_signal();

-- 6. Enable Supabase Realtime on all synchronized tables
ALTER TABLE public.rounds REPLICA IDENTITY FULL;
ALTER TABLE public.announcements REPLICA IDENTITY FULL;
ALTER TABLE public.teams REPLICA IDENTITY FULL;
ALTER TABLE public.round_submissions REPLICA IDENTITY FULL;
ALTER TABLE public.tab_violations REPLICA IDENTITY FULL;
ALTER TABLE public.leaderboard_signals REPLICA IDENTITY FULL;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'rounds',
    'announcements',
    'teams',
    'round_submissions',
    'tab_violations',
    'leaderboard_signals'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_table
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    END IF;
  END LOOP;
END $$;

-- 7. Update public leaderboard RPC (excludes disabled teams, preserves schema)
CREATE OR REPLACE FUNCTION public.get_public_leaderboard()
RETURNS TABLE (
  rank bigint,
  team_name text,
  college_name text,
  round1_score integer,
  round2_score integer,
  total_score integer,
  last_submission timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH sub_times AS (
    SELECT
      team_uuid,
      MAX(submitted_at) AS last_sub
    FROM public.round_submissions
    WHERE status = 'submitted'
    GROUP BY team_uuid
  )
  SELECT
    ROW_NUMBER() OVER (
      ORDER BY
        t.total_score DESC,
        COALESCE(s.last_sub, t.created_at) ASC,
        t.created_at ASC
    ) AS rank,
    t.team_name,
    t.college_name,
    t.round1_score,
    t.round2_score,
    t.total_score,
    s.last_sub AS last_submission
  FROM public.teams t
  LEFT JOIN sub_times s ON s.team_uuid = t.id
  WHERE NOT t.is_disabled
  ORDER BY rank ASC;
$$;

-- 8. Helper to recalculate a team's total violation_penalty safely
CREATE OR REPLACE FUNCTION public._sync_team_violation_penalty(p_team_uuid uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total_penalty integer := 0;
BEGIN
  SELECT COALESCE(SUM(penalty_applied), 0)
  INTO v_total_penalty
  FROM public.round_submissions
  WHERE team_uuid = p_team_uuid;

  UPDATE public.teams
  SET
    violation_penalty = LEAST(140, GREATEST(0, v_total_penalty)),
    updated_at = now()
  WHERE id = p_team_uuid;

  RETURN LEAST(140, GREATEST(0, v_total_penalty));
END;
$$;

-- 9. Update sync_expired_rounds(): closes expired rounds AND finalizes overdue
--    in-progress submissions on the server automatically (never relies solely on browser)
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

  -- Finalize any in_progress attempts whose round expired more than 5 seconds ago
  -- (gives open browsers a brief window to flush final keystroke; otherwise grades server-side)
  PERFORM set_config('bughunt.trusted_grading', 'on', true);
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
    SET status = 'submitted', submitted_at = v_now
    WHERE id = v_sub.id;

    PERFORM public._grade_team_round(v_sub.team_uuid, v_sub.round_id);
  END LOOP;
  PERFORM set_config('bughunt.trusted_grading', 'off', true);

  RETURN v_closed_count;
END;
$$;

-- 10. Admin Round Lifecycle RPCs: Start, Pause, Resume, Close, End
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

  UPDATE public.rounds
  SET
    status = 'active',
    duration_minutes = v_duration,
    starts_at = v_now,
    ends_at = v_now + make_interval(mins => v_duration),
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

  IF v_rem <= 0 THEN
    UPDATE public.rounds
    SET
      status = 'completed',
      closed_at = COALESCE(closed_at, v_now),
      close_reason = 'expired',
      remaining_seconds = 0,
      paused_at = NULL,
      updated_at = v_now
    WHERE id = p_round_id
    RETURNING * INTO v_round;
    RETURN to_jsonb(v_round);
  END IF;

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

  UPDATE public.rounds
  SET
    status = 'active',
    paused_at = NULL,
    starts_at = COALESCE(v_round.starts_at, v_now),
    ends_at = v_now + make_interval(secs => v_rem),
    remaining_seconds = v_rem,
    closed_at = NULL,
    close_reason = NULL,
    updated_at = v_now
  WHERE id = p_round_id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_close_round(p_round_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_round public.rounds;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  UPDATE public.rounds
  SET
    status = 'completed',
    closed_at = v_now,
    ends_at = v_now,
    paused_at = NULL,
    remaining_seconds = 0,
    close_reason = 'manual',
    updated_at = v_now
  WHERE id = p_round_id
  RETURNING * INTO v_round;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round % not found.', p_round_id;
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;

-- End Round: stops round AND immediately auto-submits, grades & locks all in-progress attempts
CREATE OR REPLACE FUNCTION public.admin_end_round(p_round_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_round public.rounds;
  v_sub record;
  v_team record;
  v_auto_submitted integer := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  UPDATE public.rounds
  SET
    status = 'completed',
    closed_at = v_now,
    ends_at = v_now,
    paused_at = NULL,
    remaining_seconds = 0,
    close_reason = 'ended',
    updated_at = v_now
  WHERE id = p_round_id
  RETURNING * INTO v_round;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round % not found.', p_round_id;
  END IF;

  -- Ensure any team with saved answers has a submission row
  FOR v_team IN
    SELECT DISTINCT ta.team_uuid
    FROM public.team_answers ta
    WHERE ta.round_id = p_round_id
      AND NOT EXISTS (
        SELECT 1 FROM public.round_submissions rs
        WHERE rs.team_uuid = ta.team_uuid AND rs.round_id = p_round_id
      )
  LOOP
    INSERT INTO public.round_submissions (team_uuid, round_id, started_at, status)
    VALUES (v_team.team_uuid, p_round_id, v_now, 'in_progress')
    ON CONFLICT (team_uuid, round_id) DO NOTHING;
  END LOOP;

  -- Auto-submit, lock, and server-grade every in-progress submission
  PERFORM set_config('bughunt.trusted_grading', 'on', true);
  FOR v_sub IN
    SELECT id, team_uuid
    FROM public.round_submissions
    WHERE round_id = p_round_id
      AND status = 'in_progress'
    FOR UPDATE
  LOOP
    UPDATE public.round_submissions
    SET
      status = 'submitted',
      submitted_at = v_now,
      is_locked = true,
      locked_reason = COALESCE(locked_reason, 'Round ended by administrator')
    WHERE id = v_sub.id;

    PERFORM public._grade_team_round(v_sub.team_uuid, p_round_id);
    v_auto_submitted := v_auto_submitted + 1;
  END LOOP;
  PERFORM set_config('bughunt.trusted_grading', 'off', true);

  RETURN jsonb_build_object(
    'round', to_jsonb(v_round),
    'auto_submitted', v_auto_submitted
  );
END;
$$;

-- 11. Admin Disable / Enable Team RPC
CREATE OR REPLACE FUNCTION public.admin_set_team_disabled(
  p_team_uuid uuid,
  p_disabled boolean,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated public.teams;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  UPDATE public.teams
  SET
    is_disabled = COALESCE(p_disabled, false),
    disabled_at = CASE WHEN COALESCE(p_disabled, false) THEN now() ELSE NULL END,
    disabled_reason = CASE WHEN COALESCE(p_disabled, false) THEN COALESCE(NULLIF(trim(p_reason), ''), 'Disabled by administrator') ELSE '' END,
    updated_at = now()
  WHERE id = p_team_uuid
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team not found.';
  END IF;

  RETURN to_jsonb(v_updated) - 'auth_email' - 'user_id';
END;
$$;

-- 12. Tab-Switching Violation Recording RPC
--     1st violation: warning (0 penalty)
--     2nd violation: -5 marks penalty applied immediately
--     3rd violation: attempt locked + auto-submitted/graded server-side
CREATE OR REPLACE FUNCTION public.record_tab_violation(
  p_round_id integer,
  p_reason text DEFAULT 'Tab switch / window focus loss'
)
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
  v_now timestamptz := now();
  v_new_count integer;
  v_penalty_added integer := 0;
  v_new_penalty_applied integer;
  v_lock_now boolean := false;
  v_locked_reason text;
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
  IF NOT FOUND OR v_round.status <> 'active' THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'Round is not currently running.');
  END IF;

  SELECT * INTO v_sub
  FROM public.round_submissions
  WHERE team_uuid = v_team.id AND round_id = p_round_id
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.round_submissions (team_uuid, round_id, started_at, status)
    VALUES (v_team.id, p_round_id, v_now, 'in_progress')
    RETURNING * INTO v_sub;
  END IF;

  IF v_sub.is_locked OR v_sub.status = 'submitted' THEN
    RETURN jsonb_build_object(
      'recorded', false,
      'violation_count', v_sub.violation_count,
      'penalty_applied', v_sub.penalty_applied,
      'penalty_added', 0,
      'is_locked', v_sub.is_locked,
      'locked_reason', v_sub.locked_reason,
      'total_score', v_team.total_score
    );
  END IF;

  v_new_count := v_sub.violation_count + 1;
  v_new_penalty_applied := v_sub.penalty_applied;

  IF v_new_count = 2 AND v_sub.penalty_applied = 0 THEN
    v_penalty_added := 5;
    v_new_penalty_applied := 5;
  ELSIF v_new_count >= 3 THEN
    IF v_sub.penalty_applied = 0 THEN
      v_penalty_added := 5;
      v_new_penalty_applied := 5;
    END IF;
    v_lock_now := true;
    v_locked_reason := 'Attempt locked after 3 tab-switching violations';
  END IF;

  INSERT INTO public.tab_violations (
    team_uuid, round_id, violation_number, penalty_marks, reason, created_at
  )
  VALUES (
    v_team.id,
    p_round_id,
    v_new_count,
    v_penalty_added,
    COALESCE(NULLIF(trim(p_reason), ''), 'Tab switch / window focus loss'),
    v_now
  );

  UPDATE public.round_submissions
  SET
    violation_count = v_new_count,
    penalty_applied = v_new_penalty_applied,
    is_locked = CASE WHEN v_lock_now THEN true ELSE is_locked END,
    locked_reason = CASE WHEN v_lock_now THEN v_locked_reason ELSE locked_reason END,
    status = CASE WHEN v_lock_now THEN 'submitted' ELSE status END,
    submitted_at = CASE WHEN v_lock_now THEN COALESCE(submitted_at, v_now) ELSE submitted_at END,
    last_violation_at = v_now
  WHERE id = v_sub.id
  RETURNING * INTO v_sub;

  IF v_lock_now THEN
    PERFORM set_config('bughunt.trusted_grading', 'on', true);
    PERFORM public._grade_team_round(v_team.id, p_round_id);
    PERFORM set_config('bughunt.trusted_grading', 'off', true);
  END IF;

  PERFORM public._sync_team_violation_penalty(v_team.id);

  SELECT * INTO v_team FROM public.teams WHERE id = v_team.id;

  RETURN jsonb_build_object(
    'recorded', true,
    'violation_count', v_sub.violation_count,
    'penalty_applied', v_sub.penalty_applied,
    'penalty_added', v_penalty_added,
    'is_locked', v_sub.is_locked,
    'locked_reason', v_sub.locked_reason,
    'total_score', v_team.total_score
  );
END;
$$;

-- 13. Admin Override Violation / Unlock / Waive Penalty RPC
CREATE OR REPLACE FUNCTION public.admin_override_violation(
  p_team_uuid uuid,
  p_round_id integer,
  p_violation_count integer DEFAULT 0,
  p_waive_penalty boolean DEFAULT true,
  p_unlock boolean DEFAULT true,
  p_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_round public.rounds;
  v_sub public.round_submissions;
  v_team public.teams;
  v_next_penalty integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round % not found.', p_round_id;
  END IF;

  SELECT * INTO v_sub
  FROM public.round_submissions
  WHERE team_uuid = p_team_uuid AND round_id = p_round_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No attempt record found for team in Round %.', p_round_id;
  END IF;

  v_next_penalty := CASE WHEN COALESCE(p_waive_penalty, true) THEN 0 ELSE v_sub.penalty_applied END;

  UPDATE public.round_submissions
  SET
    violation_count = GREATEST(0, COALESCE(p_violation_count, 0)),
    penalty_applied = v_next_penalty,
    is_locked = CASE WHEN COALESCE(p_unlock, true) THEN false ELSE is_locked END,
    locked_reason = CASE WHEN COALESCE(p_unlock, true) THEN NULL ELSE locked_reason END,
    status = CASE
      WHEN COALESCE(p_unlock, true)
        AND v_sub.is_locked
        AND v_round.status IN ('active', 'paused')
      THEN 'in_progress'
      ELSE status
    END,
    submitted_at = CASE
      WHEN COALESCE(p_unlock, true)
        AND v_sub.is_locked
        AND v_round.status IN ('active', 'paused')
      THEN NULL
      ELSE submitted_at
    END
  WHERE id = v_sub.id
  RETURNING * INTO v_sub;

  PERFORM public._sync_team_violation_penalty(p_team_uuid);

  IF COALESCE(trim(p_note), '') <> '' THEN
    UPDATE public.teams
    SET adjustment_note = trim(p_note), updated_at = now()
    WHERE id = p_team_uuid;
  END IF;

  SELECT * INTO v_team FROM public.teams WHERE id = p_team_uuid;

  RETURN jsonb_build_object(
    'submission', to_jsonb(v_sub),
    'team', to_jsonb(v_team) - 'auth_email' - 'user_id'
  );
END;
$$;

-- 14. Update get_round_workspace, save_team_answer, submit_round_attempt
--     to enforce is_disabled, is_locked, paused, closed, and ended states cleanly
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

  IF v_team.is_disabled THEN
    RAISE EXCEPTION 'Team access has been disabled by the administrator.';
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

  -- Never expose questions unless round is active/paused for an existing attempt or already submitted
  IF NOT (
    (v_round.status = 'active' AND (v_round.ends_at IS NULL OR v_round.ends_at > now()) AND NOT COALESCE(v_submission.is_locked, false))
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

-- 15. Strict Function Execution Grants
REVOKE ALL ON FUNCTION public._bump_leaderboard_signal() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._sync_team_violation_penalty(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_leaderboard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_expired_rounds() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_start_round(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_pause_round(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_resume_round(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_close_round(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_end_round(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_set_team_disabled(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_tab_violation(integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_override_violation(uuid, integer, integer, boolean, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_round_workspace(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_team_answer(integer, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_round_attempt(integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_public_leaderboard() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_expired_rounds() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_tab_violation(integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_round_workspace(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_team_answer(integer, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_round_attempt(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_start_round(integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_pause_round(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_resume_round(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_close_round(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_end_round(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_team_disabled(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_override_violation(uuid, integer, integer, boolean, boolean, text) TO authenticated;
