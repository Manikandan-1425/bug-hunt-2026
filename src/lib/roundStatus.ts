import type { Round, RoundSubmission } from '../types/competition';

export type ParticipantRoundStatusLabel =
  | 'Waiting for Admin'
  | 'Round Open'
  | 'Round Running'
  | 'Round Paused'
  | 'Round Closed'
  | 'Attempt Submitted'
  | 'Attempt Locked';

export type ParticipantRoundDisplayBadge =
  | 'Active'
  | 'Paused'
  | 'Not Started Yet'
  | 'Completed'
  | 'Attempt Locked';

export function formatParticipantRoundBadge(
  statusLabel: ParticipantRoundStatusLabel
): ParticipantRoundDisplayBadge {
  if (statusLabel === 'Attempt Locked') return 'Attempt Locked';
  if (statusLabel === 'Round Closed' || statusLabel === 'Attempt Submitted') {
    return 'Completed';
  }
  if (statusLabel === 'Round Paused') return 'Paused';
  if (statusLabel === 'Round Open' || statusLabel === 'Round Running') return 'Active';
  return 'Not Started Yet';
}

export function isRoundServerOpen(round: Round, nowMs = Date.now()): boolean {
  if (round.status !== 'active') return false;
  if (!round.ends_at) return true;
  return new Date(round.ends_at).getTime() > nowMs;
}

export function getParticipantRoundStatus(
  round: Round,
  submission?: RoundSubmission | null,
  nowMs = Date.now()
): ParticipantRoundStatusLabel {
  if (submission?.is_locked) {
    return 'Attempt Locked';
  }
  if (submission?.status === 'submitted') {
    return 'Attempt Submitted';
  }
  if (
    round.status === 'completed' ||
    (round.status === 'active' &&
      round.ends_at &&
      new Date(round.ends_at).getTime() <= nowMs)
  ) {
    return 'Round Closed';
  }
  if (
    round.status === 'active' &&
    submission?.status === 'in_progress' &&
    submission.attempt_ends_at &&
    new Date(submission.attempt_ends_at).getTime() <= nowMs
  ) {
    return 'Attempt Submitted';
  }
  if (round.status === 'paused') {
    return 'Round Paused';
  }
  if (round.status === 'active') {
    return submission?.status === 'in_progress' ? 'Round Running' : 'Round Open';
  }
  return 'Waiting for Admin';
}
