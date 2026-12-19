-- ============================================================================
-- BUG HUNT 2026 - Migration 012: Optional Leader Contact on Team Registration
-- Allows team registration with only team_name, college_name, and password
-- (no name/email/phone required). Existing teams and constraints preserved.
-- ============================================================================

ALTER TABLE public.teams
  ALTER COLUMN leader_name SET DEFAULT '',
  ALTER COLUMN leader_email SET DEFAULT '',
  ALTER COLUMN leader_phone SET DEFAULT '';

DROP INDEX IF EXISTS public.idx_teams_leader_email_lower;
CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_leader_email_lower
  ON public.teams (lower(leader_email))
  WHERE length(trim(leader_email)) > 0;
