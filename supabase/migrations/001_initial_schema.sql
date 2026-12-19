-- ============================================================================
-- BUG HUNT 2026 - Hardened Supabase Schema, RLS & Server-Side Scoring RPCs
-- Security Audited: Least-privilege grants, isolated internal helpers,
-- server-side Edge Function login rate-limiting, strict RLS & 150-pt cap.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.admin_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL DEFAULT 'Administrator',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rounds (
  id integer PRIMARY KEY CHECK (id IN (1, 2)),
  title text NOT NULL,
  subtitle text NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'active', 'paused', 'completed')),
  duration_minutes integer NOT NULL DEFAULT 30 CHECK (duration_minutes > 0 AND duration_minutes <= 360),
  max_score integer NOT NULL CHECK (max_score > 0 AND max_score <= 150),
  starts_at timestamptz,
  ends_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  team_id text NOT NULL UNIQUE,
  auth_email text NOT NULL UNIQUE,
  team_name text NOT NULL UNIQUE,
  college_name text NOT NULL,
  leader_name text NOT NULL,
  leader_email text NOT NULL,
  leader_phone text NOT NULL,
  members jsonb NOT NULL DEFAULT '[]'::jsonb,
  round1_score integer NOT NULL DEFAULT 0 CHECK (round1_score >= 0 AND round1_score <= 150),
  round2_score integer NOT NULL DEFAULT 0 CHECK (round2_score >= 0 AND round2_score <= 150),
  manual_adjustment integer NOT NULL DEFAULT 0 CHECK (manual_adjustment >= -150 AND manual_adjustment <= 150),
  adjustment_note text DEFAULT '',
  total_score integer GENERATED ALWAYS AS (
    LEAST(150, GREATEST(0, round1_score + round2_score + manual_adjustment))
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id integer NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  order_index integer NOT NULL DEFAULT 1,
  title text NOT NULL,
  category text NOT NULL DEFAULT 'Code Debugging',
  difficulty text NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  question_type text NOT NULL DEFAULT 'mcq' CHECK (question_type IN ('mcq', 'text')),
  prompt text NOT NULL,
  code_snippet text,
  language text DEFAULT 'javascript',
  options jsonb,
  correct_answer text NOT NULL,
  case_sensitive boolean NOT NULL DEFAULT false,
  points integer NOT NULL DEFAULT 10 CHECK (points > 0 AND points <= 150),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.round_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_uuid uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  round_id integer NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted')),
  score integer NOT NULL DEFAULT 0 CHECK (score >= 0 AND score <= 150),
  UNIQUE (team_uuid, round_id)
);

CREATE TABLE IF NOT EXISTS public.team_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_uuid uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  round_id integer NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  answer_text text NOT NULL DEFAULT '',
  is_correct boolean,
  points_awarded integer NOT NULL DEFAULT 0,
  saved_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (team_uuid, question_id)
);

CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  body text NOT NULL,
  priority text NOT NULL DEFAULT 'info' CHECK (priority IN ('info', 'warning', 'urgent')),
  pinned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Server-only rate-limit tracking for team-login Edge Function (service_role only)
CREATE TABLE IF NOT EXISTS public.login_rate_limits (
  rate_key text PRIMARY KEY,
  attempts integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_teams_total_score ON public.teams (total_score DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_teams_team_id_upper ON public.teams (upper(team_id));
CREATE INDEX IF NOT EXISTS idx_questions_round_order ON public.questions (round_id, order_index);
CREATE INDEX IF NOT EXISTS idx_team_answers_team_round ON public.team_answers (team_uuid, round_id);
CREATE INDEX IF NOT EXISTS idx_round_submissions_team ON public.round_submissions (team_uuid, round_id);

-- Enforce combined max_score across Round 1 & Round 2 <= 150
CREATE OR REPLACE FUNCTION public.check_rounds_max_score_sum()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_other_max integer;
BEGIN
  SELECT COALESCE(SUM(max_score), 0) INTO v_other_max
  FROM public.rounds
  WHERE id <> NEW.id;

  IF v_other_max + NEW.max_score > 150 THEN
    RAISE EXCEPTION 'Combined maximum score across Round 1 and Round 2 cannot exceed 150 (currently % + % = %)',
      v_other_max, NEW.max_score, v_other_max + NEW.max_score;
  END IF;

  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_check_rounds_max_score ON public.rounds;
CREATE TRIGGER trg_check_rounds_max_score
  BEFORE INSERT OR UPDATE ON public.rounds
  FOR EACH ROW EXECUTE FUNCTION public.check_rounds_max_score_sum();

-- Seed the two competition rounds (60 + 90 = 150 max points)
INSERT INTO public.rounds (id, title, subtitle, description, status, duration_minutes, max_score)
VALUES
  (
    1,
    'Round 1: Recon & Triage',
    'Syntax Diagnostics, Logic Bugs & Output Forensics',
    'Identify broken control flows, off-by-one anomalies, race conditions, and insecure defaults across polyglot snippets.',
    'upcoming',
    30,
    60
  ),
  (
    2,
    'Round 2: Deep Exploit & Patch',
    'Vulnerability Hunting, Security Audits & Root-Cause Fixes',
    'Hunt critical security flaws, injection vectors, auth bypasses, and memory/async bugs under strict time pressure.',
    'upcoming',
    60,
    90
  )
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Security Helper Functions
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()
  );
$$;

-- Internal-only cryptographically random unique Team ID generator
CREATE OR REPLACE FUNCTION public.generate_unique_team_id()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_chars constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  v_chars_len constant integer := 32;
  v_bytes bytea;
  v_candidate text;
  v_i integer;
  v_idx integer;
BEGIN
  IF current_setting('bughunt.trusted_registration', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Forbidden: generate_unique_team_id is internal-only.';
  END IF;

  LOOP
    v_bytes := gen_random_bytes(6);
    v_candidate := 'BH26-';
    FOR v_i IN 0..5 LOOP
      v_idx := 1 + (get_byte(v_bytes, v_i) % v_chars_len);
      v_candidate := v_candidate || substr(v_chars, v_idx, 1);
    END LOOP;

    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.teams WHERE team_id = v_candidate
    );
  END LOOP;

  RETURN v_candidate;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Row-Level Security (RLS)
-- ----------------------------------------------------------------------------

ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.round_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_rate_limits ENABLE ROW LEVEL SECURITY;

-- admin_users: admins can only read their own record; all client writes denied
DROP POLICY IF EXISTS "Admins read own record" ON public.admin_users;
CREATE POLICY "Admins read own record" ON public.admin_users
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

-- rounds: publicly readable for schedule/status; only admins can insert/update/delete
DROP POLICY IF EXISTS "Public read rounds" ON public.rounds;
CREATE POLICY "Public read rounds" ON public.rounds
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "Admin manage rounds" ON public.rounds;
CREATE POLICY "Admin manage rounds" ON public.rounds
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- teams: teams read ONLY their own row; admins read/manage all; anon has zero access
DROP POLICY IF EXISTS "Teams read own profile" ON public.teams;
CREATE POLICY "Teams read own profile" ON public.teams
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

DROP POLICY IF EXISTS "Admin manage teams" ON public.teams;
CREATE POLICY "Admin manage teams" ON public.teams
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- questions: ONLY admins can read/write questions directly so answer keys never leak
DROP POLICY IF EXISTS "Admin manage questions" ON public.questions;
CREATE POLICY "Admin manage questions" ON public.questions
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- round_submissions: teams read ONLY their own rows; writes go through server-side RPCs
DROP POLICY IF EXISTS "Teams read own submissions" ON public.round_submissions;
CREATE POLICY "Teams read own submissions" ON public.round_submissions
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.teams t WHERE t.id = round_submissions.team_uuid AND t.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Admin manage submissions" ON public.round_submissions;
CREATE POLICY "Admin manage submissions" ON public.round_submissions
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- team_answers: teams read ONLY their own rows; writes go through save_team_answer RPC
DROP POLICY IF EXISTS "Teams read own answers" ON public.team_answers;
CREATE POLICY "Teams read own answers" ON public.team_answers
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.teams t WHERE t.id = team_answers.team_uuid AND t.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Admin manage answers" ON public.team_answers;
CREATE POLICY "Admin manage answers" ON public.team_answers
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- announcements: publicly readable; only admins can manage
DROP POLICY IF EXISTS "Public read announcements" ON public.announcements;
CREATE POLICY "Public read announcements" ON public.announcements
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "Admin manage announcements" ON public.announcements;
CREATE POLICY "Admin manage announcements" ON public.announcements
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- login_rate_limits: RLS enabled with ZERO policies for anon/authenticated (service_role only)

-- ----------------------------------------------------------------------------
-- 4. RPC Functions (Registration, Workspace, Auto-Save, Server Scoring, Admin)
-- ----------------------------------------------------------------------------

-- Remove legacy public auth_email lookup RPC if it previously existed
DROP FUNCTION IF EXISTS public.get_team_login_email(text);

-- Complete team registration after auth.signUp() creates the user session
CREATE OR REPLACE FUNCTION public.complete_team_registration(
  p_team_name text,
  p_college_name text,
  p_leader_name text,
  p_leader_email text,
  p_leader_phone text,
  p_members jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_auth_email text;
  v_existing public.teams;
  v_team_id text;
  v_created public.teams;
  v_members jsonb := COALESCE(p_members, '[]'::jsonb);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to complete team registration.';
  END IF;

  IF public.is_admin() THEN
    RAISE EXCEPTION 'Administrator accounts cannot register as a competing team.';
  END IF;

  SELECT * INTO v_existing FROM public.teams WHERE user_id = v_uid;
  IF FOUND THEN
    RETURN to_jsonb(v_existing) - 'auth_email' - 'user_id';
  END IF;

  IF p_team_name IS NULL OR length(trim(p_team_name)) < 2 OR length(trim(p_team_name)) > 80 THEN
    RAISE EXCEPTION 'Team name must be between 2 and 80 characters.';
  END IF;

  IF p_college_name IS NULL OR length(trim(p_college_name)) < 2 OR length(trim(p_college_name)) > 150 THEN
    RAISE EXCEPTION 'College name is required.';
  END IF;

  IF p_leader_name IS NULL OR length(trim(p_leader_name)) < 2 THEN
    RAISE EXCEPTION 'Leader name is required.';
  END IF;

  IF p_leader_email IS NULL OR trim(p_leader_email) !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'A valid leader email address is required.';
  END IF;

  IF p_leader_phone IS NULL OR length(trim(p_leader_phone)) < 6 THEN
    RAISE EXCEPTION 'A valid leader phone number is required.';
  END IF;

  IF jsonb_typeof(v_members) <> 'array' OR jsonb_array_length(v_members) > 3 THEN
    RAISE EXCEPTION 'Members must be a JSON array with at most 3 additional teammates.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.teams WHERE lower(team_name) = lower(trim(p_team_name))) THEN
    RAISE EXCEPTION 'Team name "%" is already registered.', trim(p_team_name);
  END IF;

  SELECT email INTO v_auth_email FROM auth.users WHERE id = v_uid;
  IF v_auth_email IS NULL THEN
    RAISE EXCEPTION 'Authenticated user record not found.';
  END IF;

  PERFORM set_config('bughunt.trusted_registration', 'on', true);
  v_team_id := public.generate_unique_team_id();
  PERFORM set_config('bughunt.trusted_registration', 'off', true);

  INSERT INTO public.teams (
    user_id,
    team_id,
    auth_email,
    team_name,
    college_name,
    leader_name,
    leader_email,
    leader_phone,
    members
  )
  VALUES (
    v_uid,
    v_team_id,
    v_auth_email,
    trim(p_team_name),
    trim(p_college_name),
    trim(p_leader_name),
    trim(p_leader_email),
    trim(p_leader_phone),
    v_members
  )
  RETURNING * INTO v_created;

  RETURN to_jsonb(v_created) - 'auth_email' - 'user_id';
END;
$$;

-- Public leaderboard RPC (exposes ONLY rank, team_name, college_name, scores, last_submission — NEVER team_id, auth_email, or PII)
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
  ORDER BY rank ASC;
$$;

-- Fetch round questions for an authenticated team WITHOUT exposing correct_answer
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

  IF v_round.status = 'active' AND NOT FOUND THEN
    INSERT INTO public.round_submissions (team_uuid, round_id, started_at, status)
    VALUES (v_team.id, p_round_id, now(), 'in_progress')
    RETURNING * INTO v_submission;
  END IF;

  -- Never expose challenge questions unless round is active or this team already submitted
  IF NOT (v_round.status = 'active' OR v_submission.status = 'submitted') THEN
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

-- Automatic answer saving RPC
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

  SELECT * INTO v_team FROM public.teams WHERE user_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team profile not found.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND OR v_round.status <> 'active' THEN
    RAISE EXCEPTION 'Round % is not currently active.', p_round_id;
  END IF;

  IF v_round.ends_at IS NOT NULL AND v_now > (v_round.ends_at + interval '15 seconds') THEN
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

-- Internal-only helper to grade a single team's round strictly on the server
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
  v_q record;
  v_ans text;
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

  FOR v_q IN
    SELECT id, correct_answer, case_sensitive, points
    FROM public.questions
    WHERE round_id = p_round_id
  LOOP
    SELECT answer_text INTO v_ans
    FROM public.team_answers
    WHERE team_uuid = p_team_uuid AND question_id = v_q.id;

    v_ans := COALESCE(trim(v_ans), '');
    IF v_ans = '' THEN
      v_correct := false;
    ELSIF v_q.case_sensitive THEN
      v_correct := (v_ans = trim(v_q.correct_answer));
    ELSE
      v_correct := (lower(v_ans) = lower(trim(v_q.correct_answer)));
    END IF;

    v_pts := CASE WHEN v_correct THEN v_q.points ELSE 0 END;
    v_raw_score := v_raw_score + v_pts;

    UPDATE public.team_answers
    SET is_correct = v_correct, points_awarded = v_pts
    WHERE team_uuid = p_team_uuid AND question_id = v_q.id;
  END LOOP;

  -- Cap at round max_score and ensure total across both rounds never exceeds 150
  IF p_round_id = 1 THEN
    SELECT round2_score INTO v_other_score FROM public.teams WHERE id = p_team_uuid;
  ELSE
    SELECT round1_score INTO v_other_score FROM public.teams WHERE id = p_team_uuid;
  END IF;

  v_capped_score := LEAST(v_round_max, v_raw_score, GREATEST(0, 150 - COALESCE(v_other_score, 0)));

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

-- Team submits round -> Server-side score calculation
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

  SELECT * INTO v_team FROM public.teams WHERE user_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team profile not found.';
  END IF;

  SELECT * INTO v_round FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round not found.';
  END IF;

  IF v_round.status NOT IN ('active', 'completed') THEN
    RAISE EXCEPTION 'Round % is not open for submission.', p_round_id;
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

-- Admin: Recalculate all submitted scores for a round (or all rounds) server-side
CREATE OR REPLACE FUNCTION public.admin_recalculate_scores(p_round_id integer DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sub record;
  v_count integer := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  PERFORM set_config('bughunt.trusted_grading', 'on', true);
  FOR v_sub IN
    SELECT team_uuid, round_id
    FROM public.round_submissions
    WHERE status = 'submitted'
      AND (p_round_id IS NULL OR round_id = p_round_id)
  LOOP
    PERFORM public._grade_team_round(v_sub.team_uuid, v_sub.round_id);
    v_count := v_count + 1;
  END LOOP;
  PERFORM set_config('bughunt.trusted_grading', 'off', true);

  RETURN v_count;
END;
$$;

-- Admin: Delete a team cleanly (including its auth.users account)
CREATE OR REPLACE FUNCTION public.admin_delete_team(p_team_uuid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  SELECT user_id INTO v_user_id FROM public.teams WHERE id = p_team_uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team not found.';
  END IF;

  DELETE FROM public.teams WHERE id = p_team_uuid;
  DELETE FROM auth.users WHERE id = v_user_id;
END;
$$;

-- Admin: Update team scores safely within each round's max_score and overall 150 cap
CREATE OR REPLACE FUNCTION public.admin_update_team_scores(
  p_team_uuid uuid,
  p_round1_score integer,
  p_round2_score integer,
  p_manual_adjustment integer,
  p_adjustment_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_r1_max integer;
  v_r2_max integer;
  v_updated public.teams;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  SELECT COALESCE((SELECT max_score FROM public.rounds WHERE id = 1), 60) INTO v_r1_max;
  SELECT COALESCE((SELECT max_score FROM public.rounds WHERE id = 2), 90) INTO v_r2_max;

  UPDATE public.teams
  SET
    round1_score = GREATEST(0, LEAST(v_r1_max, p_round1_score)),
    round2_score = GREATEST(0, LEAST(v_r2_max, p_round2_score)),
    manual_adjustment = GREATEST(-150, LEAST(150, p_manual_adjustment)),
    adjustment_note = COALESCE(p_adjustment_note, ''),
    updated_at = now()
  WHERE id = p_team_uuid
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team not found.';
  END IF;

  RETURN to_jsonb(v_updated) - 'auth_email' - 'user_id';
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Strict Function Execution Privileges (Revoke PUBLIC/anon defaults first)
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.check_rounds_max_score_sum() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.generate_unique_team_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._grade_team_round(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_team_registration(text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_leaderboard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_round_workspace(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_team_answer(integer, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_round_attempt(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_recalculate_scores(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_delete_team(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_update_team_scores(uuid, integer, integer, integer, text) FROM PUBLIC, anon, authenticated;

-- Publicly callable RPCs (strictly read-only public leaderboard)
GRANT EXECUTE ON FUNCTION public.get_public_leaderboard() TO anon, authenticated;

-- Authenticated team & admin RPCs (internal helpers remain completely ungranted)
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_team_registration(text, text, text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_round_workspace(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_team_answer(integer, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_round_attempt(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_recalculate_scores(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_team(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_team_scores(uuid, integer, integer, integer, text) TO authenticated;
