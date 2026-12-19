-- ============================================================
-- BUG HUNT 2026 - Migration 011: Round 2 Name -> Debug Sprint
-- Preserves all teams, questions, submissions, and round status.
-- ============================================================

UPDATE public.rounds
SET
  title = 'ROUND 2 – DEBUG SPRINT',
  description = 'Predict the exact multiline console output for 20 code challenges (6 Easy, 8 Medium, 6 Hard • 5 marks each). 5 teams are eliminated after Round 2.'
WHERE id = 2;
