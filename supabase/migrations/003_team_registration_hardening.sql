-- ============================================================================
-- BUG HUNT 2026 - Migration 003: Server-Side Team Registration Hardening
-- ============================================================================
-- 1. Adds case-insensitive unique indexes on team_name and leader_email to
--    prevent duplicate team registrations under concurrent requests.
-- 2. Adds atomic registration rate-limiting RPC (service_role only).
-- 3. Restricts legacy complete_team_registration RPC to service_role so
--    public registrations must go through the rate-limited team-register
--    Edge Function.
-- ============================================================================

-- 1. Case-insensitive uniqueness guards on public.teams
CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_team_name_lower
  ON public.teams (lower(team_name));

CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_leader_email_lower
  ON public.teams (lower(leader_email));

-- 2. Atomic registration rate limiter (reuses server-only login_rate_limits table)
CREATE OR REPLACE FUNCTION public.consume_team_registration_attempt(
  p_ip_key text,
  p_max_attempts integer DEFAULT 10,
  p_window_seconds integer DEFAULT 3600,
  p_block_seconds integer DEFAULT 3600
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_window interval;
  v_block interval;
  v_clean_ip_key text := NULLIF(trim(COALESCE(p_ip_key, '')), '');
  v_row public.login_rate_limits;
BEGIN
  IF v_clean_ip_key IS NULL THEN
    RAISE EXCEPTION 'Registration rate-limit key must be non-empty.';
  END IF;

  IF p_max_attempts IS NULL OR p_max_attempts < 1
     OR p_window_seconds IS NULL OR p_window_seconds < 1
     OR p_block_seconds IS NULL OR p_block_seconds < 1 THEN
    RAISE EXCEPTION 'Rate-limit thresholds and durations must be positive integers.';
  END IF;

  v_window := make_interval(secs => p_window_seconds);
  v_block := make_interval(secs => p_block_seconds);

  INSERT INTO public.login_rate_limits (
    rate_key,
    attempts,
    window_started_at,
    blocked_until,
    updated_at
  )
  VALUES (v_clean_ip_key, 1, v_now, NULL, v_now)
  ON CONFLICT (rate_key) DO UPDATE
  SET
    attempts = CASE
      WHEN public.login_rate_limits.blocked_until IS NOT NULL
           AND public.login_rate_limits.blocked_until > v_now
        THEN public.login_rate_limits.attempts
      WHEN (public.login_rate_limits.window_started_at + v_window) <= v_now
        THEN 1
      ELSE public.login_rate_limits.attempts + 1
    END,
    window_started_at = CASE
      WHEN public.login_rate_limits.blocked_until IS NOT NULL
           AND public.login_rate_limits.blocked_until > v_now
        THEN public.login_rate_limits.window_started_at
      WHEN (public.login_rate_limits.window_started_at + v_window) <= v_now
        THEN v_now
      ELSE public.login_rate_limits.window_started_at
    END,
    blocked_until = CASE
      WHEN public.login_rate_limits.blocked_until IS NOT NULL
           AND public.login_rate_limits.blocked_until > v_now
        THEN public.login_rate_limits.blocked_until
      WHEN (
        CASE
          WHEN (public.login_rate_limits.window_started_at + v_window) <= v_now THEN 1
          ELSE public.login_rate_limits.attempts + 1
        END
      ) > p_max_attempts
        THEN v_now + v_block
      ELSE NULL
    END,
    updated_at = v_now
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'allowed',
    NOT (v_row.blocked_until IS NOT NULL AND v_row.blocked_until > v_now)
  );
END;
$$;

-- 3. Strict function privileges: service_role only
REVOKE ALL ON FUNCTION public.consume_team_registration_attempt(text, integer, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_team_registration_attempt(text, integer, integer, integer)
  TO service_role;

-- Close direct client registration RPC bypass so all registrations flow through team-register
REVOKE ALL ON FUNCTION public.complete_team_registration(text, text, text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_team_registration(text, text, text, text, text, jsonb)
  TO service_role;
