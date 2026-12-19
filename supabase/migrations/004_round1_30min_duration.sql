-- ============================================================================
-- BUG HUNT 2026 - Migration 004: Set Round 1 Duration to 30 Minutes
-- ============================================================================
-- Updates default round duration to 30 minutes and sets Round 1's duration
-- to 30 minutes without modifying Round 2 (60 minutes) or deleting data.
-- ============================================================================

ALTER TABLE public.rounds
  ALTER COLUMN duration_minutes SET DEFAULT 30;

UPDATE public.rounds
SET
  duration_minutes = 30,
  ends_at = CASE
    WHEN status = 'active' AND starts_at IS NOT NULL
      THEN starts_at + interval '30 minutes'
    ELSE ends_at
  END,
  updated_at = now()
WHERE id = 1;
