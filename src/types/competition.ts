export type RoundStatus = 'upcoming' | 'active' | 'paused' | 'completed';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type QuestionType = 'mcq' | 'text';
export type AnnouncementPriority = 'info' | 'warning' | 'urgent';

export interface TeamMember {
  name: string;
  email: string;
  role?: string;
}

export interface Team {
  id: string;
  team_id: string;
  team_name: string;
  college_name: string;
  leader_name: string;
  leader_email: string;
  leader_phone: string;
  members: TeamMember[];
  round1_score: number;
  round2_score: number;
  manual_adjustment: number;
  adjustment_note?: string;
  violation_penalty?: number;
  is_disabled?: boolean;
  disabled_at?: string | null;
  disabled_reason?: string;
  total_score: number;
  created_at: string;
  updated_at?: string;
}

export interface Round {
  id: 1 | 2;
  title: string;
  subtitle: string;
  description: string;
  status: RoundStatus;
  duration_minutes: number;
  max_score: number;
  starts_at: string | null;
  ends_at: string | null;
  paused_at?: string | null;
  remaining_seconds?: number | null;
  closed_at?: string | null;
  close_reason?: 'manual' | 'ended' | 'expired' | null;
  updated_at?: string;
}

export interface QuestionPublic {
  id: string;
  round_id: 1 | 2;
  order_index: number;
  title: string;
  category: string;
  difficulty: Difficulty;
  question_type: QuestionType;
  prompt: string;
  code_snippet: string | null;
  language: string | null;
  options: string[] | null;
  points: number;
}

export interface QuestionAdmin extends QuestionPublic {
  correct_answer: string;
  case_sensitive: boolean;
  created_at?: string;
}

export interface RoundSubmission {
  id: string;
  team_uuid: string;
  round_id: 1 | 2;
  started_at: string;
  attempt_ends_at?: string | null;
  paused_at?: string | null;
  remaining_seconds?: number | null;
  submitted_at: string | null;
  status: 'in_progress' | 'submitted';
  score: number;
  violation_count?: number;
  penalty_applied?: number;
  is_locked?: boolean;
  locked_reason?: string | null;
  last_violation_at?: string | null;
}

export interface AdminAttemptReviewItem {
  order_index: number;
  question_id: string;
  title: string;
  category: string;
  difficulty: Difficulty;
  question_type: QuestionType;
  language: string | null;
  points: number;
  options: string[] | null;
  correct_answer: string;
  team_answer: string;
  is_correct: boolean | null;
  points_awarded: number;
}

export interface AdminAttemptReview {
  team: Team;
  round: Round;
  submission: RoundSubmission | null;
  allocated_count: number;
  items: AdminAttemptReviewItem[];
}

export interface TabViolation {
  id: string;
  team_uuid: string;
  round_id: 1 | 2;
  violation_number: number;
  penalty_marks: number;
  reason: string;
  created_at: string;
}

export interface RecordViolationResult {
  recorded: boolean;
  violation_count?: number;
  penalty_applied?: number;
  penalty_added?: number;
  is_locked?: boolean;
  locked_reason?: string | null;
  total_score?: number;
  reason?: string;
}

export interface AdminOverrideViolationResult {
  submission: RoundSubmission;
  team: Team;
}

export interface AdminEndRoundResult {
  round: Round;
  auto_submitted: number;
}

export interface RoundWorkspace {
  round: Round;
  submission: RoundSubmission | null;
  questions: QuestionPublic[];
  answers: Record<string, string>;
}

export interface SubmitRoundResult {
  round_id: number;
  score: number;
  total_score: number;
  submitted_at: string;
  already_submitted: boolean;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: AnnouncementPriority;
  pinned: boolean;
  created_at: string;
}

export interface LeaderboardEntry {
  rank: number;
  team_name: string;
  college_name: string;
  round1_score: number;
  round2_score: number;
  total_score: number;
  last_submission: string | null;
}

export interface RegistrationPayload {
  teamName: string;
  collegeName: string;
  leaderName: string;
  leaderEmail: string;
  leaderPhone: string;
  members: TeamMember[];
  password: string;
}

export interface AdminUser {
  user_id: string;
  email: string;
  full_name: string;
}
