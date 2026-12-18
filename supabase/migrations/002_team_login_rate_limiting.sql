-- ============================================================================
-- BUG HUNT 2026 - Migration 002: Atomic Rate Limiting for Team Login Edge Function
-- ============================================================================
-- Creates the server-only login_rate_limits store and two atomic RPCs:
--   1. public.consume_team_login_attempt
--   2. public.complete_team_login_attempt
-- Execution is restricted exclusively to service_role.
-- ============================================================================

-- 1. Server-only rate-limit table (inaccessible to PUBLIC, anon, authenticated)
CREATE TABLE IF NOT EXISTS public.login_rate_limits (
  rate_key text PRIMARY KEY,
  attempts integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_login_rate_limits_blocked_until
  ON public.login_rate_limits (blocked_until)
  WHERE blocked_until IS NOT NULL;

ALTER TABLE public.login_rate_limits ENABLE ROW LEVEL SECURITY;

-- Defense-in-depth: zero RLS policies + explicit table-level revokes
REVOKE ALL ON TABLE public.login_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.login_rate_limits TO service_role;

-- 2. Atomic rate-limit check & slot consumption (concurrency-safe via row locks)
CREATE OR REPLACE FUNCTION public.consume_team_login_attempt(
  p_ip_key text,
  p_team_key text,
  p_max_ip_attempts integer DEFAULT 20,
  p_max_team_attempts integer DEFAULT 8,
  p_window_seconds integer DEFAULT 900,
  p_block_seconds integer DEFAULT 900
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
  v_item record;
  v_row public.login_rate_limits;
  v_any_blocked boolean := false;
  v_clean_ip_key text := NULLIF(trim(COALESCE(p_ip_key, '')), '');
  v_clean_team_key text := NULLIF(trim(COALESCE(p_team_key, '')), '');
BEGIN
  IF v_clean_ip_key IS NULL OR v_clean_team_key IS NULL THEN
    RAISE EXCEPTION 'Both IP and Team rate-limit keys must be non-empty.';
  END IF;

  IF p_max_ip_attempts IS NULL OR p_max_ip_attempts < 1
     OR p_max_team_attempts IS NULL OR p_max_team_attempts < 1
     OR p_window_seconds IS NULL OR p_window_seconds < 1
     OR p_block_seconds IS NULL OR p_block_seconds < 1 THEN
    RAISE EXCEPTION 'Rate-limit thresholds and durations must be positive integers.';
  END IF;

  v_window := make_interval(secs => p_window_seconds);
  v_block := make_interval(secs => p_block_seconds);

  -- Acquire row locks in deterministic sorted key order inside one transaction
  -- to eliminate race conditions and prevent deadlocks under concurrent bursts.
  FOR v_item IN
    SELECT k, m
    FROM (
      VALUES
        (v_clean_ip_key, p_max_ip_attempts),
        (v_clean_team_key, p_max_team_attempts)
    ) AS keys(k, m)
    ORDER BY k ASC
  LOOP
    INSERT INTO public.login_rate_limits (
      rate_key,
      attempts,
      window_started_at,
      blocked_until,
      updated_at
    )
    VALUES (v_item.k, 1, v_now, NULL, v_now)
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
        ) > v_item.m
          THEN v_now + v_block
        ELSE NULL
      END,
      updated_at = v_now
    RETURNING * INTO v_row;

    IF v_row.blocked_until IS NOT NULL AND v_row.blocked_until > v_now THEN
      v_any_blocked := true;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('allowed', NOT v_any_blocked);
END;
$$;

-- 3. Clear Team ID failure counter and release IP slot after verified login
CREATE OR REPLACE FUNCTION public.complete_team_login_attempt(
  p_ip_key text DEFAULT NULL,
  p_team_key text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
BEGIN
  IF p_team_key IS NOT NULL AND length(trim(p_team_key)) > 0 THEN
    DELETE FROM public.login_rate_limits
    WHERE rate_key = p_team_key;
  END IF;

  IF p_ip_key IS NOT NULL AND length(trim(p_ip_key)) > 0 THEN
    UPDATE public.login_rate_limits
    SET
      attempts = GREATEST(0, attempts - 1),
      blocked_until = NULL,
      updated_at = v_now
    WHERE rate_key = p_ip_key
      AND (blocked_until IS NULL OR blocked_until <= v_now);

    DELETE FROM public.login_rate_limits
    WHERE rate_key = p_ip_key
      AND attempts <= 0
      AND (blocked_until IS NULL OR blocked_until <= v_now);
  END IF;
END;
$$;

-- 4. Strict execution permissions: revoke defaults, grant exclusively to service_role
REVOKE ALL ON FUNCTION public.consume_team_login_attempt(text, text, integer, integer, integer, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_team_login_attempt(text, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.consume_team_login_attempt(text, text, integer, integer, integer, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_team_login_attempt(text, text)
  TO service_role;
