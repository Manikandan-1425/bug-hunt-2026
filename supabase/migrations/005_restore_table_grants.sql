-- ============================================================================
-- BUG HUNT 2026 - Migration 005: Restore Required Table Grants (With RLS)
-- ============================================================================
-- Restores service_role grants across all public tables (fixing 42501 errors
-- in Edge Functions) and ensures anon/authenticated have minimal required
-- table privileges enforced by existing Row-Level Security (RLS) policies.
-- ============================================================================

-- 1. Server-side Edge Functions & admin RPCs (service_role)
GRANT ALL ON TABLE
  public.admin_users,
  public.announcements,
  public.login_rate_limits,
  public.questions,
  public.round_submissions,
  public.rounds,
  public.team_answers,
  public.teams
TO service_role;

-- 2. Public (anon) read access strictly for public schedule & announcements
REVOKE ALL ON TABLE
  public.admin_users,
  public.login_rate_limits,
  public.questions,
  public.round_submissions,
  public.team_answers,
  public.teams
FROM PUBLIC, anon;

GRANT SELECT ON TABLE public.rounds, public.announcements TO anon;

-- 3. Authenticated teams & admins (strictly gated by RLS policies on each table)
REVOKE ALL ON TABLE public.login_rate_limits FROM authenticated;
GRANT SELECT ON TABLE public.admin_users TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.announcements,
  public.questions,
  public.round_submissions,
  public.rounds,
  public.team_answers,
  public.teams
TO authenticated;
