-- ============================================================================
-- BUG HUNT 2026 - Migration 013: Reset Rounds to 'upcoming' (Not Started Yet)
-- Clears stale ended/completed test status on public.rounds so Round 1 and
-- Round 2 display "Not Started Yet" until the Admin explicitly starts them.
-- Preserves all registered teams, questions, scores, and existing submissions.
-- ============================================================================

UPDATE public.rounds
SET
  status = 'upcoming',
  starts_at = NULL,
  ends_at = NULL,
  paused_at = NULL,
  remaining_seconds = NULL,
  closed_at = NULL,
  close_reason = NULL,
  updated_at = now()
WHERE id IN (1, 2);
