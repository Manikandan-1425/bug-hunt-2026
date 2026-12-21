import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bell,
  Calculator,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileJson,
  FileSpreadsheet,
  HelpCircle,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Square,
  StopCircle,
  Trash2,
  Trophy,
  Unlock,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useRealtimeSync } from '../hooks/useRealtimeSync';
import { adminSupabase } from '../lib/supabase';
import { normalizeOutputAnswer } from '../lib/answerNormalization';
import { CountdownTimer } from '../components/CountdownTimer';
import { competitionService } from '../services/competitionService';
import type {
  AdminAttemptReview,
  Announcement,
  AnnouncementPriority,
  Difficulty,
  LeaderboardEntry,
  QuestionAdmin,
  QuestionType,
  Round,
  RoundSubmission,
  TabViolation,
  Team,
} from '../types/competition';

type AdminTab =
  | 'rounds'
  | 'teams'
  | 'violations'
  | 'questions'
  | 'scores'
  | 'leaderboard'
  | 'announcements';

type AdminRoundAction = 'upcoming' | 'start' | 'pause' | 'resume' | 'close' | 'end';

interface QuestionDraft {
  id?: string;
  round_id: 1 | 2;
  order_index: number;
  title: string;
  category: string;
  difficulty: Difficulty;
  question_type: QuestionType;
  prompt: string;
  code_snippet: string;
  language: string;
  optionsText: string;
  correct_answer: string;
  case_sensitive: boolean;
  points: number;
}

const EMPTY_QUESTION: QuestionDraft = {
  round_id: 1,
  order_index: 1,
  title: '',
  category: 'Code Debugging',
  difficulty: 'medium',
  question_type: 'mcq',
  prompt: '',
  code_snippet: '',
  language: 'javascript',
  optionsText: 'Option A\nOption B\nOption C\nOption D',
  correct_answer: 'Option A',
  case_sensitive: false,
  points: 2,
};

export function AdminDashboardPage() {
  const { admin } = useAuth();
  const [tab, setTab] = useState<AdminTab>('rounds');
  const [teams, setTeams] = useState<Team[]>([]);
  const [rounds, setRounds] = useState<Round[]>([]);
  const [questions, setQuestions] = useState<QuestionAdmin[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [submissions, setSubmissions] = useState<RoundSubmission[]>([]);
  const [violations, setViolations] = useState<TabViolation[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters & Modals
  const [teamQuery, setTeamQuery] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Team | null>(null);
  const [scoreEditTeam, setScoreEditTeam] = useState<Team | null>(null);
  const [scoreForm, setScoreForm] = useState({ r1: 0, r2: 0, adj: 0, note: '' });

  // Question editor
  const [questionRoundFilter, setQuestionRoundFilter] = useState<1 | 2>(1);
  const [questionDraft, setQuestionDraft] = useState<QuestionDraft | null>(null);

  // Team allocated questions & attempt review modal
  const [reviewTeam, setReviewTeam] = useState<Team | null>(null);
  const [reviewRoundId, setReviewRoundId] = useState<1 | 2>(1);
  const [reviewData, setReviewData] = useState<AdminAttemptReview | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);

  // Announcement form
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annPriority, setAnnPriority] = useState<AnnouncementPriority>('info');
  const [annPinned, setAnnPinned] = useState(false);

  const syncLiveAdminData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const results = await Promise.allSettled([
        competitionService.adminGetTeams(),
        competitionService.getRounds(),
        competitionService.adminGetQuestions(),
        competitionService.getPublicLeaderboard(),
        competitionService.getAnnouncements(),
        competitionService.adminGetSubmissions(),
        competitionService.adminGetViolations(),
      ]);

      if (results[0].status === 'fulfilled') setTeams(results[0].value);
      if (results[1].status === 'fulfilled') setRounds(results[1].value);
      if (results[2].status === 'fulfilled') setQuestions(results[2].value);
      if (results[3].status === 'fulfilled') setLeaderboard(results[3].value);
      if (results[4].status === 'fulfilled') setAnnouncements(results[4].value);
      if (results[5].status === 'fulfilled') setSubmissions(results[5].value);
      if (results[6].status === 'fulfilled') setViolations(results[6].value);

      if (showSpinner) {
        const coreRejected = results
          .slice(0, 5)
          .find((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (coreRejected) {
          setBanner({
            type: 'error',
            text:
              coreRejected.reason instanceof Error
                ? coreRejected.reason.message
                : 'Failed to load admin data.',
          });
        }
      }
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);

  const loadAll = useCallback(() => syncLiveAdminData(true), [syncLiveAdminData]);

  const { connectionState } = useRealtimeSync({
    channelKey: 'admin-rounds-sync',
    realtimeClient: adminSupabase,
    watches: [
      { table: 'rounds' },
      { table: 'teams' },
      { table: 'round_submissions' },
      { table: 'team_round_allocations' },
      { table: 'tab_violations' },
      { table: 'announcements' },
      { table: 'leaderboard_signals' },
    ],
    fallbackIntervalMs: 4000,
    onSync: (reason) => syncLiveAdminData(reason === 'mount'),
  });

  const notify = (type: 'success' | 'error', text: string) => {
    setBanner({ type, text });
  };

  // ---------------- ROUNDS MANAGEMENT ----------------
  const handleRoundAction = async (
    round: Round,
    action: AdminRoundAction,
    overrideDurationMinutes?: number
  ) => {
    try {
      const effectiveDuration =
        overrideDurationMinutes && overrideDurationMinutes >= 1
          ? overrideDurationMinutes
          : round.duration_minutes;

      if (action === 'upcoming') {
        await competitionService.adminSetRoundStatus(round.id, 'upcoming');
        notify('success', `Round ${round.id} status set to Upcoming.`);
      } else if (action === 'start') {
        await competitionService.adminStartRound(round.id, effectiveDuration);
        notify('success', `Round ${round.id} started (${effectiveDuration}:00) for all teams.`);
      } else if (action === 'pause') {
        await competitionService.adminPauseRound(round.id);
        notify('success', `Round ${round.id} paused and participant timers frozen.`);
      } else if (action === 'resume') {
        await competitionService.adminResumeRound(round.id);
        notify('success', `Round ${round.id} resumed cleanly for all teams.`);
      } else if (action === 'close') {
        await competitionService.adminCloseRound(round.id);
        notify('success', `Round ${round.id} closed for all teams.`);
      } else if (action === 'end') {
        const res = await competitionService.adminEndRound(round.id);
        notify(
          'success',
          `Round ${round.id} ended. Auto-submitted and locked ${res.auto_submitted} active attempt(s).`
        );
      }

      await syncLiveAdminData(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update round.');
    }
  };

  const handleRoundExpired = useCallback(async () => {
    try {
      await competitionService.syncExpiredRounds();
      await syncLiveAdminData(false);
    } catch {
      // ignore transient expiry sync failure
    }
  }, [syncLiveAdminData]);

  const handleSaveRoundConfig = async (
    roundId: 1 | 2,
    durationMinutes: number,
    maxScore: number
  ) => {
    try {
      await competitionService.adminUpdateRound(roundId, {
        duration_minutes: durationMinutes,
        max_score: maxScore,
      });
      notify('success', `Round ${roundId} configuration updated.`);
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update round config.');
    }
  };

  // ---------------- TEAM MANAGEMENT ----------------
  const handleDeleteTeam = async () => {
    if (!deleteTarget) return;
    try {
      await competitionService.adminDeleteTeam(deleteTarget.id);
      notify('success', `Deleted team "${deleteTarget.team_name}" (${deleteTarget.team_id}).`);
      setDeleteTarget(null);
      await syncLiveAdminData(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete team.');
    }
  };

  const handleToggleDisableTeam = async (target: Team) => {
    const nextDisabled = !target.is_disabled;
    try {
      await competitionService.adminSetTeamDisabled(
        target.id,
        nextDisabled,
        nextDisabled ? 'Disabled by administrator' : ''
      );
      notify(
        'success',
        nextDisabled
          ? `Disabled team "${target.team_name}" (${target.team_id}) — participant access revoked.`
          : `Re-enabled team "${target.team_name}" (${target.team_id}).`
      );
      await syncLiveAdminData(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update team access.');
    }
  };

  const handleOverrideViolation = async (
    sub: RoundSubmission,
    unlock: boolean,
    waivePenalty: boolean
  ) => {
    try {
      await competitionService.adminOverrideViolation(
        sub.team_uuid,
        sub.round_id,
        unlock ? 0 : (sub.violation_count ?? 0),
        waivePenalty,
        unlock,
        unlock
          ? `Admin override: unlocked Round ${sub.round_id} & waived penalty`
          : `Admin override: waived penalty for Round ${sub.round_id}`
      );
      notify(
        'success',
        unlock
          ? `Unlocked Round ${sub.round_id} attempt and reset violations.`
          : `Waived violation penalty for Round ${sub.round_id}.`
      );
      await syncLiveAdminData(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to apply violation override.');
    }
  };

  // ---------------- SCORE MANAGEMENT ----------------
  const openScoreEditor = (team: Team) => {
    setScoreEditTeam(team);
    setScoreForm({
      r1: team.round1_score,
      r2: team.round2_score,
      adj: team.manual_adjustment,
      note: team.adjustment_note ?? '',
    });
  };

  const handleSaveScores = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scoreEditTeam) return;
    try {
      await competitionService.adminUpdateTeamScores(
        scoreEditTeam.id,
        scoreForm.r1,
        scoreForm.r2,
        scoreForm.adj,
        scoreForm.note
      );
      notify('success', `Updated scores for ${scoreEditTeam.team_name} (capped at 140).`);
      setScoreEditTeam(null);
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update scores.');
    }
  };

  const handleRecalculateAll = async () => {
    try {
      const count = await competitionService.adminRecalculateScores(null);
      notify('success', `Server-side re-grading completed for ${count} submitted round(s).`);
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to recalculate scores.');
    }
  };

  // ---------------- QUESTION MANAGEMENT ----------------
  const openEditQuestion = (q: QuestionAdmin) => {
    setQuestionDraft({
      id: q.id,
      round_id: q.round_id,
      order_index: q.order_index,
      title: q.title,
      category: q.category,
      difficulty: q.difficulty,
      question_type: q.question_type,
      prompt: q.prompt,
      code_snippet: q.code_snippet ?? '',
      language: q.language ?? 'javascript',
      optionsText: Array.isArray(q.options) ? q.options.join('\n') : '',
      correct_answer: q.correct_answer,
      case_sensitive: q.case_sensitive,
      points: q.points,
    });
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!questionDraft) return;
    try {
      const parsedOptions =
        questionDraft.question_type === 'mcq'
          ? questionDraft.optionsText
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean)
          : null;

      await competitionService.adminUpsertQuestion({
        id: questionDraft.id,
        round_id: questionDraft.round_id,
        order_index: questionDraft.order_index,
        title: questionDraft.title.trim(),
        category: questionDraft.category.trim(),
        difficulty: questionDraft.difficulty,
        question_type: questionDraft.question_type,
        prompt: questionDraft.prompt.trim(),
        code_snippet: questionDraft.code_snippet.trim() || null,
        language: questionDraft.language.trim() || null,
        options: parsedOptions,
        correct_answer:
          questionDraft.question_type === 'text'
            ? normalizeOutputAnswer(questionDraft.correct_answer)
            : questionDraft.correct_answer.trim(),
        case_sensitive: questionDraft.case_sensitive,
        points: questionDraft.points,
      });
      notify(
        'success',
        questionDraft.id ? 'Question updated.' : 'New question added.'
      );
      setQuestionDraft(null);
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save question.');
    }
  };

  const handleDeleteQuestion = async (id: string) => {
    try {
      await competitionService.adminDeleteQuestion(id);
      notify('success', 'Question deleted.');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete question.');
    }
  };

  // ---------------- ANNOUNCEMENTS ----------------
  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await competitionService.adminCreateAnnouncement(annTitle, annBody, annPriority, annPinned);
      setAnnTitle('');
      setAnnBody('');
      setAnnPriority('info');
      setAnnPinned(false);
      notify('success', 'Announcement published.');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to post announcement.');
    }
  };

  const handleDeleteAnnouncement = async (id: string) => {
    try {
      await competitionService.adminDeleteAnnouncement(id);
      notify('success', 'Announcement removed.');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to remove announcement.');
    }
  };

  // ---------------- EXPORT RESULTS ----------------
  const exportCsv = () => {
    const headers = [
      'Rank',
      'Team ID',
      'Team Name',
      'College Name',
      'Leader Name',
      'Leader Email',
      'Leader Phone',
      'Round 1 Score',
      'Round 2 Score',
      'Manual Adjustment',
      'Total Score (Max 140)',
      'Registered At',
    ];
    const sorted = [...teams].sort((a, b) => b.total_score - a.total_score);
    const escapeCsv = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
    const rows = sorted.map((t, idx) =>
      [
        idx + 1,
        t.team_id,
        t.team_name,
        t.college_name,
        t.leader_name,
        t.leader_email,
        t.leader_phone,
        t.round1_score,
        t.round2_score,
        t.manual_adjustment,
        t.total_score,
        t.created_at,
      ]
        .map(escapeCsv)
        .join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bughunt-2026-results-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    const sorted = [...teams].sort((a, b) => b.total_score - a.total_score);
    const payload = sorted.map((t, idx) => ({
      rank: idx + 1,
      team_id: t.team_id,
      team_name: t.team_name,
      college_name: t.college_name,
      leader_name: t.leader_name,
      leader_email: t.leader_email,
      leader_phone: t.leader_phone,
      members: t.members,
      round1_score: t.round1_score,
      round2_score: t.round2_score,
      manual_adjustment: t.manual_adjustment,
      total_score: t.total_score,
      created_at: t.created_at,
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bughunt-2026-results-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredTeams = teams.filter((t) => {
    const q = teamQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      t.team_name.toLowerCase().includes(q) ||
      t.team_id.toLowerCase().includes(q) ||
      t.college_name.toLowerCase().includes(q) ||
      t.leader_name.toLowerCase().includes(q)
    );
  });

  const getRoundBankStats = (rid: 1 | 2) => {
    const qs = questions.filter((q) => q.round_id === rid);
    const easy = qs.filter((q) => q.difficulty === 'easy').length;
    const medium = qs.filter((q) => q.difficulty === 'medium').length;
    const hard = qs.filter((q) => q.difficulty === 'hard').length;
    const targets =
      rid === 1
        ? { total: 20, easy: 8, medium: 8, hard: 4 }
        : { total: 20, easy: 6, medium: 8, hard: 6 };
    const isSufficient =
      qs.length >= targets.total &&
      easy >= targets.easy &&
      medium >= targets.medium &&
      hard >= targets.hard;
    return { total: qs.length, easy, medium, hard, isSufficient };
  };

  const openAttemptReview = async (targetTeam: Team, roundId: 1 | 2 = 1) => {
    setReviewTeam(targetTeam);
    setReviewRoundId(roundId);
    setReviewLoading(true);
    setReviewData(null);
    try {
      const res = await competitionService.adminGetTeamAttemptReview(targetTeam.id, roundId);
      setReviewData(res);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Unable to load team allocation review.');
    } finally {
      setReviewLoading(false);
    }
  };

  const roundQuestions = questions.filter((q) => q.round_id === questionRoundFilter);
  const roundQuestionPoints = roundQuestions.reduce((acc, q) => acc + q.points, 0);
  const selectedRoundStats = getRoundBankStats(questionRoundFilter);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header */}
      <div className="cyber-card-glow rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-cyan-400 flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5" />
            Administrator Control Center
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1">
            BUG HUNT 2026 Operations
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Signed in as <span className="text-cyan-300">{admin?.email}</span> • {teams.length} Teams •{' '}
            {questions.length} Questions
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-mono border ${
              connectionState === 'connected'
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                : connectionState === 'offline'
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                  : 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
            }`}
          >
            {connectionState === 'offline' ? (
              <WifiOff className="w-3.5 h-3.5" />
            ) : (
              <Wifi className="w-3.5 h-3.5" />
            )}
            {connectionState === 'connected'
              ? 'Live Realtime'
              : connectionState === 'offline'
                ? 'Offline'
                : connectionState === 'local'
                  ? 'Local Sync'
                  : 'Syncing...'}
          </span>
          <button
            type="button"
            onClick={exportCsv}
            className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-mono text-emerald-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={exportJson}
            className="px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-xs font-mono text-cyan-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileJson className="w-3.5 h-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="p-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
            title="Reload Data"
          >
            <RefreshCw className="w-4 h-4 text-cyan-400" />
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl px-4 py-3 text-sm border flex items-center justify-between ${
            banner.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/35 text-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs font-mono opacity-75 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {(
          [
            { id: 'rounds', label: 'Manage Rounds', icon: Play },
            { id: 'teams', label: `Teams (${teams.length})`, icon: Users },
            {
              id: 'violations',
              label: `Violations (${submissions.filter((s) => (s.violation_count ?? 0) > 0 || s.is_locked).length})`,
              icon: AlertTriangle,
            },
            { id: 'questions', label: `Questions (${questions.length})`, icon: HelpCircle },
            { id: 'scores', label: 'Manage Scores', icon: Calculator },
            { id: 'leaderboard', label: 'Leaderboard', icon: Trophy },
            { id: 'announcements', label: 'Announcements', icon: Bell },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
                active
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/45'
                  : 'bg-slate-900/70 text-slate-400 hover:text-slate-200 border border-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="cyber-card rounded-2xl p-12 flex justify-center">
          <div className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
        </div>
      ) : (
        <>
          {/* TAB 1: ROUNDS */}
          {tab === 'rounds' && (
            <div className="grid md:grid-cols-2 gap-6">
              {rounds.map((round) => (
                <RoundConfigCard
                  key={round.id}
                  round={round}
                  bankStats={getRoundBankStats(round.id)}
                  onAction={handleRoundAction}
                  onConfigSave={handleSaveRoundConfig}
                  onExpire={handleRoundExpired}
                />
              ))}
            </div>
          )}

          {/* TAB 2: TEAMS */}
          {tab === 'teams' && (
            <div className="cyber-card rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={teamQuery}
                    onChange={(e) => setTeamQuery(e.target.value)}
                    placeholder="Filter by Team ID, team name, or college..."
                    className="w-full pl-10 pr-4 py-2 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
                  />
                </div>
                <span className="text-xs font-mono text-slate-400">
                  {filteredTeams.length} team(s)
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-[#050a18] border-b border-slate-800 text-[11px] font-mono uppercase text-slate-400">
                      <th className="py-3 px-4">Team ID</th>
                      <th className="py-3 px-4">Team &amp; College</th>
                      <th className="py-3 px-4 text-right">Score</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredTeams.map((t) => (
                      <tr key={t.id} className="hover:bg-cyan-500/5">
                        <td className="py-3 px-4 font-mono text-xs text-cyan-300">{t.team_id}</td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-white flex items-center gap-2">
                            <span>{t.team_name}</span>
                            {t.is_disabled && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/35">
                                Disabled
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400">{t.college_name}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-cyan-300">
                          <div>{t.total_score} / 140</div>
                          {(t.violation_penalty ?? 0) > 0 && (
                            <div className="text-[10px] text-rose-300 font-normal">
                              -{t.violation_penalty} penalty
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void openAttemptReview(t, 1)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-sky-300 cursor-pointer"
                              title="View Allocated Questions & Submission Review"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleDisableTeam(t)}
                              className={`p-1.5 rounded-lg border cursor-pointer ${
                                t.is_disabled
                                  ? 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                                  : 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/30 text-amber-300'
                              }`}
                              title={t.is_disabled ? 'Enable Team Access' : 'Disable Team Access'}
                            >
                              {t.is_disabled ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : (
                                <Ban className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => openScoreEditor(t)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 cursor-pointer"
                              title="Edit Score"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(t)}
                              className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 cursor-pointer"
                              title="Delete Team"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: VIOLATIONS & OVERRIDES */}
          {tab === 'violations' && (
            <div className="space-y-6">
              <div className="cyber-card rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display font-semibold text-white">
                      Team Violations &amp; Attempt Locks (Live)
                    </h2>
                    <p className="text-xs text-slate-400">
                      2nd violation applies a 5-mark penalty; 3rd violation locks the attempt. Overrides sync immediately.
                    </p>
                  </div>
                </div>
                {submissions.filter((s) => (s.violation_count ?? 0) > 0 || s.is_locked).length ===
                0 ? (
                  <div className="p-8 text-center text-sm text-slate-400">
                    No tab-switching violations or locked attempts recorded yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-[#050a18] border-b border-slate-800 text-[11px] font-mono uppercase text-slate-400">
                          <th className="py-3 px-4">Team</th>
                          <th className="py-3 px-4">Round</th>
                          <th className="py-3 px-4">Violations</th>
                          <th className="py-3 px-4">Penalty</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Admin Override</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {submissions
                          .filter((s) => (s.violation_count ?? 0) > 0 || s.is_locked)
                          .map((sub) => {
                            const teamObj = teams.find((t) => t.id === sub.team_uuid);
                            return (
                              <tr key={sub.id} className="hover:bg-cyan-500/5">
                                <td className="py-3 px-4">
                                  <div className="font-semibold text-white">
                                    {teamObj?.team_name ?? sub.team_uuid}
                                  </div>
                                  <div className="text-xs font-mono text-cyan-300">
                                    {teamObj?.team_id ?? ''}
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-mono text-xs">
                                  Round {sub.round_id}
                                </td>
                                <td className="py-3 px-4 font-mono text-amber-300 font-bold">
                                  {sub.violation_count ?? 0} / 3
                                </td>
                                <td className="py-3 px-4 font-mono text-rose-300">
                                  {(sub.penalty_applied ?? 0) > 0
                                    ? `-${sub.penalty_applied} marks`
                                    : '0'}
                                </td>
                                <td className="py-3 px-4 text-xs">
                                  {sub.is_locked ? (
                                    <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/35 font-mono">
                                      Attempt Locked
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/35 font-mono">
                                      Active / Flagged
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-right">
                                  <div className="inline-flex flex-wrap items-center justify-end gap-2">
                                    {(sub.penalty_applied ?? 0) > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => void handleOverrideViolation(sub, false, true)}
                                        className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-xs font-mono text-amber-200 inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <RotateCcw className="w-3.5 h-3.5" />
                                        Waive -5 Penalty
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void handleOverrideViolation(sub, true, true)}
                                      className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-mono text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <Unlock className="w-3.5 h-3.5" />
                                      Unlock &amp; Reset
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {violations.length > 0 && (
                <div className="cyber-card rounded-2xl p-5 space-y-3">
                  <h3 className="font-display text-sm font-bold text-white">
                    Recent Violation Event Stream
                  </h3>
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {violations.map((v) => {
                      const teamObj = teams.find((t) => t.id === v.team_uuid);
                      return (
                        <div
                          key={v.id}
                          className="rounded-xl bg-[#050a18] border border-slate-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-cyan-300">
                              {teamObj?.team_name ?? v.team_uuid}
                            </span>
                            <span className="text-slate-500">•</span>
                            <span className="font-mono text-slate-300">R{v.round_id}</span>
                            <span className="text-slate-500">•</span>
                            <span className="text-amber-300 font-mono">
                              Violation #{v.violation_number}
                            </span>
                            {v.penalty_marks > 0 && (
                              <span className="text-rose-300 font-mono font-bold">
                                (-{v.penalty_marks} marks)
                              </span>
                            )}
                            <span className="text-slate-400">— {v.reason}</span>
                          </div>
                          <span className="font-mono text-[11px] text-slate-500">
                            {new Date(v.created_at).toLocaleTimeString()}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: QUESTIONS */}
          {tab === 'questions' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {([1, 2] as const).map((rid) => (
                    <button
                      key={rid}
                      type="button"
                      onClick={() => setQuestionRoundFilter(rid)}
                      className={`px-4 py-2 rounded-xl text-xs font-mono border cursor-pointer ${
                        questionRoundFilter === rid
                          ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                          : 'bg-slate-900 border-slate-800 text-slate-400'
                      }`}
                    >
                      Round {rid}
                    </button>
                  ))}
                  <span className="text-xs font-mono text-slate-400 ml-2">
                    Sum of points: <strong className="text-cyan-300">{roundQuestionPoints}</strong>{' '}
                    / {rounds.find((r) => r.id === questionRoundFilter)?.max_score ?? '-'} max
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setQuestionDraft({
                      ...EMPTY_QUESTION,
                      round_id: questionRoundFilter,
                      question_type: questionRoundFilter === 1 ? 'mcq' : 'text',
                      points: questionRoundFilter === 1 ? 2 : 5,
                      case_sensitive: questionRoundFilter === 2,
                      optionsText:
                        questionRoundFilter === 1
                          ? 'Option A\nOption B\nOption C\nOption D'
                          : '',
                      correct_answer: questionRoundFilter === 1 ? 'Option A' : '',
                      order_index: roundQuestions.length + 1,
                    })
                  }
                  className="neon-btn px-4 py-2 rounded-xl text-xs font-semibold text-slate-950 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add Question
                </button>
              </div>

              {/* Difficulty Bank Distribution & Warning */}
              <div
                className={`rounded-2xl p-4 border flex flex-wrap items-center justify-between gap-3 text-xs font-mono ${
                  selectedRoundStats.isSufficient
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                }`}
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-bold">
                    Round {questionRoundFilter} Pool: {selectedRoundStats.total} / 20 Questions
                  </span>
                  <span>
                    Easy: {selectedRoundStats.easy}/{questionRoundFilter === 1 ? 8 : 6}
                  </span>
                  <span>Medium: {selectedRoundStats.medium}/8</span>
                  <span>
                    Hard: {selectedRoundStats.hard}/{questionRoundFilter === 1 ? 4 : 6}
                  </span>
                </div>
                {!selectedRoundStats.isSufficient && (
                  <span className="inline-flex items-center gap-1.5 text-amber-300">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Insufficient questions in bank for full randomized difficulty quota!
                  </span>
                )}
              </div>

              <div className="space-y-3">
                {roundQuestions.map((q) => (
                  <div
                    key={q.id}
                    className="cyber-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                        <span className="text-cyan-300 font-bold">#{q.order_index}</span>
                        <span className="px-2 py-0.5 rounded bg-blue-500/15 text-sky-300">
                          {q.category}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 uppercase">
                          {q.question_type}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 uppercase">
                          {q.difficulty}
                        </span>
                        <span className="text-emerald-300 font-bold">{q.points} pts</span>
                      </div>
                      <h3 className="font-display font-semibold text-white">{q.title}</h3>
                      <p className="text-xs text-slate-400 line-clamp-2">{q.prompt}</p>
                      <pre className="text-[11px] font-mono text-emerald-300/90 whitespace-pre-wrap">
                        Answer Key: {q.correct_answer}
                      </pre>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditQuestion(q)}
                        className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteQuestion(q.id)}
                        className="px-3 py-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs text-rose-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 4: MANAGE SCORES */}
          {tab === 'scores' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 cyber-card rounded-2xl p-4">
                <p className="text-xs text-slate-300">
                  All total scores are strictly capped at <strong>140 marks</strong> at the
                  database level (Round 1 max 40, Round 2 max 100). Re-run server-side grading if you modify question answer keys.
                </p>
                <button
                  type="button"
                  onClick={() => void handleRecalculateAll()}
                  className="neon-btn px-4 py-2 rounded-xl text-xs font-semibold text-slate-950 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Calculator className="w-4 h-4" />
                  Recalculate All Scores Server-Side
                </button>
              </div>

              <div className="cyber-card rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-[#050a18] border-b border-slate-800 text-[11px] font-mono uppercase text-slate-400">
                        <th className="py-3 px-4">Team</th>
                        <th className="py-3 px-4 text-right">Round 1</th>
                        <th className="py-3 px-4 text-right">Round 2</th>
                        <th className="py-3 px-4 text-right">Adjustment</th>
                        <th className="py-3 px-4 text-right">Total / 140</th>
                        <th className="py-3 px-4 text-right">Edit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {teams.map((t) => (
                        <tr key={t.id} className="hover:bg-cyan-500/5">
                          <td className="py-3 px-4">
                            <div className="font-semibold text-white">{t.team_name}</div>
                            <div className="text-xs font-mono text-slate-400">{t.team_id}</div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono">{t.round1_score}</td>
                          <td className="py-3 px-4 text-right font-mono">{t.round2_score}</td>
                          <td className="py-3 px-4 text-right font-mono text-amber-300">
                            {t.manual_adjustment >= 0 ? `+${t.manual_adjustment}` : t.manual_adjustment}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-cyan-300">
                            {t.total_score}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void openAttemptReview(t, 1)}
                                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-sky-300 cursor-pointer"
                              >
                                Review
                              </button>
                              <button
                                type="button"
                                onClick={() => openScoreEditor(t)}
                                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-cyan-300 cursor-pointer"
                              >
                                Adjust
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: LEADERBOARD */}
          {tab === 'leaderboard' && (
            <div className="cyber-card rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                <h2 className="font-display font-semibold text-white">Live Official Standings</h2>
                <button
                  type="button"
                  onClick={exportCsv}
                  className="text-xs font-mono text-cyan-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download CSV
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-[#050a18] border-b border-slate-800 text-[11px] font-mono uppercase text-slate-400">
                      <th className="py-3 px-4">Rank</th>
                      <th className="py-3 px-4">Team Name</th>
                      <th className="py-3 px-4">College</th>
                      <th className="py-3 px-4 text-right">R1</th>
                      <th className="py-3 px-4 text-right">R2</th>
                      <th className="py-3 px-4 text-right">Total / 140</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {leaderboard.map((entry) => (
                      <tr key={`${entry.rank}-${entry.team_name}`} className="hover:bg-cyan-500/5">
                        <td className="py-3 px-4 font-mono font-bold text-cyan-300">
                          #{entry.rank}
                        </td>
                        <td className="py-3 px-4 font-semibold text-white">{entry.team_name}</td>
                        <td className="py-3 px-4 text-slate-300">{entry.college_name}</td>
                        <td className="py-3 px-4 text-right font-mono">{entry.round1_score}</td>
                        <td className="py-3 px-4 text-right font-mono">{entry.round2_score}</td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-cyan-300">
                          {entry.total_score}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 6: ANNOUNCEMENTS */}
          {tab === 'announcements' && (
            <div className="grid lg:grid-cols-12 gap-6">
              <form
                onSubmit={handleCreateAnnouncement}
                className="lg:col-span-5 cyber-card rounded-2xl p-6 space-y-4 h-fit"
              >
                <h2 className="font-display text-lg font-bold text-white">Post Announcement</h2>
                <input
                  type="text"
                  required
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="Announcement title"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#050a18] border border-slate-700 text-sm text-white"
                />
                <textarea
                  required
                  rows={4}
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  placeholder="Broadcast message to all teams..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#050a18] border border-slate-700 text-sm text-white"
                />
                <div className="flex items-center justify-between gap-3">
                  <select
                    value={annPriority}
                    onChange={(e) => setAnnPriority(e.target.value as AnnouncementPriority)}
                    className="px-3 py-2 rounded-xl bg-[#050a18] border border-slate-700 text-xs font-mono text-white"
                  >
                    <option value="info">Info</option>
                    <option value="warning">Warning</option>
                    <option value="urgent">Urgent</option>
                  </select>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={annPinned}
                      onChange={(e) => setAnnPinned(e.target.checked)}
                      className="rounded"
                    />
                    Pin to top
                  </label>
                </div>
                <button
                  type="submit"
                  className="w-full neon-btn py-2.5 rounded-xl text-sm font-semibold text-slate-950 cursor-pointer"
                >
                  Publish Announcement
                </button>
              </form>

              <div className="lg:col-span-7 space-y-3">
                {announcements.map((ann) => (
                  <div
                    key={ann.id}
                    className="cyber-card rounded-2xl p-5 flex items-start justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <span className="font-mono text-[10px] uppercase text-cyan-300">
                        {ann.pinned ? 'PINNED • ' : ''}
                        {ann.priority}
                      </span>
                      <h3 className="font-display font-semibold text-white">{ann.title}</h3>
                      <p className="text-xs text-slate-300">{ann.body}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteAnnouncement(ann.id)}
                      className="p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Delete Team Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="cyber-card-glow rounded-2xl max-w-md w-full p-6 space-y-5">
            <h3 className="font-display text-xl font-bold text-white">Delete Team?</h3>
            <p className="text-sm text-slate-300">
              Permanently remove <strong>{deleteTarget.team_name}</strong> ({deleteTarget.team_id})
              and all of its answers and submissions? This cannot be undone.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteTeam()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-sm font-semibold text-white cursor-pointer"
              >
                Delete Team
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Score Adjustment Modal */}
      {scoreEditTeam && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveScores}
            className="cyber-card-glow rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="font-display text-xl font-bold text-white">
              Manage Scores: {scoreEditTeam.team_name}
            </h3>
            <div className="grid grid-cols-3 gap-3">
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Round 1</span>
                <input
                  type="number"
                  min={0}
                  max={rounds.find((r) => r.id === 1)?.max_score ?? 40}
                  value={scoreForm.r1}
                  onChange={(e) => setScoreForm((s) => ({ ...s, r1: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                />
              </label>
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Round 2</span>
                <input
                  type="number"
                  min={0}
                  max={rounds.find((r) => r.id === 2)?.max_score ?? 100}
                  value={scoreForm.r2}
                  onChange={(e) => setScoreForm((s) => ({ ...s, r2: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                />
              </label>
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Adjustment</span>
                <input
                  type="number"
                  value={scoreForm.adj}
                  onChange={(e) => setScoreForm((s) => ({ ...s, adj: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                />
              </label>
            </div>
            <label className="block space-y-1 text-xs font-mono text-slate-300">
              <span>Audit Note</span>
              <input
                type="text"
                value={scoreForm.note}
                onChange={(e) => setScoreForm((s) => ({ ...s, note: e.target.value }))}
                placeholder="Reason for manual adjustment"
                className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
              />
            </label>
            <p className="text-xs font-mono text-cyan-300">
              Resulting Total (capped at 140
              {(scoreEditTeam.violation_penalty ?? 0) > 0
                ? `, incl. -${scoreEditTeam.violation_penalty} violation penalty`
                : ''}
              ):{' '}
              {Math.min(
                140,
                Math.max(
                  0,
                  scoreForm.r1 +
                    scoreForm.r2 +
                    scoreForm.adj -
                    (scoreEditTeam.violation_penalty ?? 0)
                )
              )}{' '}
              / 140
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setScoreEditTeam(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="neon-btn px-5 py-2 rounded-xl text-sm font-semibold text-slate-950 cursor-pointer"
              >
                Save Scores
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Question Editor Modal */}
      {questionDraft && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveQuestion}
            className="cyber-card-glow rounded-2xl max-w-2xl w-full p-6 space-y-4 my-8"
          >
            <h3 className="font-display text-xl font-bold text-white">
              {questionDraft.id ? 'Edit Challenge Question' : 'Create Challenge Question'}
            </h3>

            <div className="grid sm:grid-cols-4 gap-3">
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Round</span>
                <select
                  value={questionDraft.round_id}
                  onChange={(e) =>
                    setQuestionDraft((q) =>
                      q ? { ...q, round_id: Number(e.target.value) as 1 | 2 } : q
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                >
                  <option value={1}>Round 1</option>
                  <option value={2}>Round 2</option>
                </select>
              </label>
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Order #</span>
                <input
                  type="number"
                  min={1}
                  value={questionDraft.order_index}
                  onChange={(e) =>
                    setQuestionDraft((q) =>
                      q ? { ...q, order_index: Number(e.target.value) } : q
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                />
              </label>
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Type</span>
                <select
                  value={questionDraft.question_type}
                  onChange={(e) =>
                    setQuestionDraft((q) =>
                      q ? { ...q, question_type: e.target.value as QuestionType } : q
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                >
                  <option value="mcq">MCQ</option>
                  <option value="text">Exact Text</option>
                </select>
              </label>
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Points</span>
                <input
                  type="number"
                  min={1}
                  max={140}
                  value={questionDraft.points}
                  onChange={(e) =>
                    setQuestionDraft((q) => (q ? { ...q, points: Number(e.target.value) } : q))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                />
              </label>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <label className="sm:col-span-2 space-y-1 text-xs font-mono text-slate-300">
                <span>Title</span>
                <input
                  type="text"
                  required
                  value={questionDraft.title}
                  onChange={(e) =>
                    setQuestionDraft((q) => (q ? { ...q, title: e.target.value } : q))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                />
              </label>
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Difficulty</span>
                <select
                  value={questionDraft.difficulty}
                  onChange={(e) =>
                    setQuestionDraft((q) =>
                      q ? { ...q, difficulty: e.target.value as Difficulty } : q
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </label>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Category</span>
                <input
                  type="text"
                  required
                  value={questionDraft.category}
                  onChange={(e) =>
                    setQuestionDraft((q) => (q ? { ...q, category: e.target.value } : q))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                />
              </label>
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Code Language</span>
                <input
                  type="text"
                  value={questionDraft.language}
                  onChange={(e) =>
                    setQuestionDraft((q) => (q ? { ...q, language: e.target.value } : q))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs font-mono text-slate-300">
              <span>Prompt</span>
              <textarea
                required
                rows={2}
                value={questionDraft.prompt}
                onChange={(e) =>
                  setQuestionDraft((q) => (q ? { ...q, prompt: e.target.value } : q))
                }
                className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
              />
            </label>

            <label className="block space-y-1 text-xs font-mono text-slate-300">
              <span>Code Snippet (optional)</span>
              <textarea
                rows={4}
                value={questionDraft.code_snippet}
                onChange={(e) =>
                  setQuestionDraft((q) => (q ? { ...q, code_snippet: e.target.value } : q))
                }
                className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 font-mono text-xs text-cyan-200"
              />
            </label>

            {questionDraft.question_type === 'mcq' && (
              <label className="block space-y-1 text-xs font-mono text-slate-300">
                <span>Options (one per line)</span>
                <textarea
                  rows={4}
                  required
                  value={questionDraft.optionsText}
                  onChange={(e) =>
                    setQuestionDraft((q) => (q ? { ...q, optionsText: e.target.value } : q))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
                />
              </label>
            )}

            <div className="grid sm:grid-cols-2 gap-3 items-start">
              <label className="space-y-1 text-xs font-mono text-slate-300">
                <span>Correct Answer (Server-Only)</span>
                {questionDraft.question_type === 'text' ? (
                  <textarea
                    rows={4}
                    required
                    spellCheck={false}
                    value={questionDraft.correct_answer}
                    onChange={(e) =>
                      setQuestionDraft((q) => (q ? { ...q, correct_answer: e.target.value } : q))
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-emerald-300 font-mono text-xs"
                  />
                ) : (
                  <input
                    type="text"
                    required
                    value={questionDraft.correct_answer}
                    onChange={(e) =>
                      setQuestionDraft((q) => (q ? { ...q, correct_answer: e.target.value } : q))
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-emerald-300 font-mono"
                  />
                )}
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 pt-6 cursor-pointer">
                <input
                  type="checkbox"
                  checked={questionDraft.case_sensitive}
                  onChange={(e) =>
                    setQuestionDraft((q) =>
                      q ? { ...q, case_sensitive: e.target.checked } : q
                    )
                  }
                />
                Case-sensitive grading
              </label>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setQuestionDraft(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="neon-btn px-5 py-2 rounded-xl text-sm font-semibold text-slate-950 cursor-pointer"
              >
                Save Question
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Team Allocated Questions & Submission Review Modal */}
      {reviewTeam && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="cyber-card-glow rounded-2xl max-w-4xl w-full p-6 space-y-5 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <p className="font-mono text-xs text-cyan-400 uppercase">
                  Allocated Questions &amp; Attempt Review
                </p>
                <h3 className="font-display text-xl font-bold text-white">
                  {reviewTeam.team_name}{' '}
                  <span className="font-mono text-sm text-cyan-300">({reviewTeam.team_id})</span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReviewTeam(null)}
                className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {([1, 2] as const).map((rid) => (
                  <button
                    key={rid}
                    type="button"
                    onClick={() => void openAttemptReview(reviewTeam, rid)}
                    className={`px-4 py-2 rounded-xl text-xs font-mono border cursor-pointer ${
                      reviewRoundId === rid
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                        : 'bg-slate-900 border-slate-800 text-slate-400'
                    }`}
                  >
                    Round {rid}
                  </button>
                ))}
              </div>
              {reviewData && (
                <div className="text-xs font-mono text-slate-300 flex flex-wrap gap-3">
                  <span>
                    Status:{' '}
                    <strong className="text-cyan-300">
                      {reviewData.submission?.status ?? 'not started'}
                    </strong>
                  </span>
                  <span>
                    Score:{' '}
                    <strong className="text-emerald-300">
                      {reviewData.submission?.score ?? 0} / {reviewData.round.max_score}
                    </strong>
                  </span>
                  <span>
                    Allocated: <strong>{reviewData.allocated_count}</strong> / 20
                  </span>
                </div>
              )}
            </div>

            {reviewLoading ? (
              <div className="py-12 flex justify-center">
                <div className="w-7 h-7 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
              </div>
            ) : !reviewData || reviewData.items.length === 0 ? (
              <p className="text-sm text-slate-400 py-6 text-center">
                No allocated questions or submission found for Round {reviewRoundId}.
              </p>
            ) : (
              <div className="space-y-3">
                {reviewData.items.map((item) => (
                  <div
                    key={item.question_id}
                    className="rounded-xl bg-[#050a18] border border-slate-800 p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-cyan-300 font-bold">Q{item.order_index}</span>
                        <span className="text-white font-semibold">{item.title}</span>
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 uppercase">
                          {item.difficulty}
                        </span>
                        <span className="text-slate-400">{item.points} pts</span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded ${
                          item.is_correct === true
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : item.is_correct === false
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {item.is_correct === true
                          ? `Correct (+${item.points_awarded})`
                          : item.is_correct === false
                            ? 'Incorrect (0)'
                            : 'Pending / In Progress'}
                      </span>
                    </div>

                    {Array.isArray(item.options) && item.options.length > 0 && (
                      <p className="text-[11px] font-mono text-slate-400">
                        Team Option Order: {item.options.join(' | ')}
                      </p>
                    )}

                    <div className="grid sm:grid-cols-2 gap-3 text-xs font-mono">
                      <div className="p-2.5 rounded-lg bg-[#03060f] border border-slate-800">
                        <span className="text-slate-500 block mb-1">Team Answer:</span>
                        <pre className="whitespace-pre-wrap text-cyan-200">
                          {item.team_answer || '(unanswered)'}
                        </pre>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#03060f] border border-slate-800">
                        <span className="text-slate-500 block mb-1">Expected Answer Key:</span>
                        <pre className="whitespace-pre-wrap text-emerald-300">
                          {item.correct_answer}
                        </pre>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function RoundConfigCard({
  round,
  bankStats,
  onAction,
  onConfigSave,
  onExpire,
}: {
  round: Round;
  bankStats: {
    total: number;
    easy: number;
    medium: number;
    hard: number;
    totalTarget?: number;
    isSufficient: boolean;
  };
  onAction: (
    round: Round,
    action: AdminRoundAction,
    overrideDurationMinutes?: number
  ) => Promise<void>;
  onConfigSave: (roundId: 1 | 2, duration: number, maxScore: number) => Promise<void>;
  onExpire: () => Promise<void>;
}) {
  const [duration, setDuration] = useState(round.duration_minutes);
  const [maxScore, setMaxScore] = useState(round.max_score);

  useEffect(() => {
    setDuration(round.duration_minutes);
    setMaxScore(round.max_score);
  }, [round.duration_minutes, round.max_score]);

  const reqEasy = round.id === 1 ? 8 : 6;
  const reqMed = 8;
  const reqHard = round.id === 1 ? 4 : 6;

  return (
    <div className="cyber-card rounded-2xl p-6 space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <span className="font-mono text-xs uppercase text-cyan-400">Round 0{round.id}</span>
          <h3 className="font-display text-xl font-bold text-white">{round.title}</h3>
          <p className="text-xs text-slate-400 mt-0.5">{round.subtitle}</p>
        </div>
        <span
          className={`px-2.5 py-1 rounded-full text-xs font-mono uppercase border ${
            round.status === 'active'
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
              : round.status === 'paused'
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                : 'bg-slate-800 text-slate-300 border-slate-700'
          }`}
        >
          {round.status}
        </span>
      </div>

      {/* Question bank counts & difficulty distribution */}
      <div
        className={`rounded-xl p-3 border text-xs font-mono space-y-1 ${
          bankStats.isSufficient
            ? 'bg-[#050a18] border-slate-800 text-slate-300'
            : 'bg-amber-500/10 border-amber-500/35 text-amber-200'
        }`}
      >
        <div className="flex items-center justify-between">
          <span>
            Question Count: <strong className="text-cyan-300">{bankStats.total}</strong> / 20
          </span>
          <span>Duration: {round.duration_minutes}m</span>
        </div>
        <div className="text-[11px] text-slate-400">
          Easy: {bankStats.easy}/{reqEasy} • Medium: {bankStats.medium}/{reqMed} • Hard:{' '}
          {bankStats.hard}/{reqHard}
        </div>
        {!bankStats.isSufficient && (
          <div className="text-[11px] text-amber-300 flex items-center gap-1 pt-0.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            Warning: Question bank has fewer questions than the required quota.
          </div>
        )}
      </div>

      {(round.status === 'active' || round.status === 'paused') && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[#050a18] border border-cyan-500/25">
          <CountdownTimer
            endsAt={round.ends_at}
            startedAt={round.starts_at}
            durationMinutes={round.duration_minutes}
            status={round.status}
            remainingSeconds={round.remaining_seconds}
            label="Live Timer"
            onExpire={() => void onExpire()}
          />
          {round.status === 'active' && round.ends_at && (
            <span className="text-[11px] font-mono text-slate-400">
              Ends at {new Date(round.ends_at).toLocaleTimeString()}
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-xs font-mono text-slate-300">
          <span>Duration (min)</span>
          <input
            type="number"
            min={5}
            max={360}
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
            className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
          />
        </label>
        <label className="space-y-1 text-xs font-mono text-slate-300">
          <span>Max Score (R1+R2 ≤ 140)</span>
          <input
            type="number"
            min={1}
            max={140}
            value={maxScore}
            onChange={(e) => setMaxScore(Number(e.target.value))}
            className="w-full px-3 py-2 rounded-lg bg-[#050a18] border border-slate-700 text-white"
          />
        </label>
      </div>

      <button
        type="button"
        onClick={() => void onConfigSave(round.id, duration, maxScore)}
        className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-mono text-cyan-300 cursor-pointer"
      >
        Save Round Configuration
      </button>

      <div className="space-y-1.5">
        <span className="text-[11px] font-mono uppercase text-slate-400">
          Round Status (Admin Control)
        </span>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => void onAction(round, 'upcoming')}
            className={`py-2 rounded-xl border text-xs font-mono cursor-pointer transition-colors ${
              round.status === 'upcoming'
                ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                : 'bg-slate-900/70 hover:bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            Upcoming
          </button>
          <button
            type="button"
            onClick={() => void onAction(round, 'start', duration)}
            className={`py-2 rounded-xl border text-xs font-mono cursor-pointer transition-colors ${
              round.status === 'active'
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200 font-semibold'
                : 'bg-slate-900/70 hover:bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            Active
          </button>
          <button
            type="button"
            onClick={() => void onAction(round, 'close')}
            className={`py-2 rounded-xl border text-xs font-mono cursor-pointer transition-colors ${
              round.status === 'completed'
                ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                : 'bg-slate-900/70 hover:bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            Completed
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-800">
        <button
          type="button"
          onClick={() => void onAction(round, 'start', duration)}
          className="py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-mono text-emerald-200 inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
          Start Round
        </button>
        {round.status === 'paused' ? (
          <button
            type="button"
            onClick={() => void onAction(round, 'resume')}
            className="py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/45 text-xs font-mono text-cyan-200 inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Resume Round
          </button>
        ) : (
          <button
            type="button"
            disabled={round.status !== 'active'}
            onClick={() => void onAction(round, 'pause')}
            className="py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-xs font-mono text-amber-200 inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Pause className="w-3.5 h-3.5" />
            Pause Round
          </button>
        )}
        <button
          type="button"
          onClick={() => void onAction(round, 'close')}
          className="py-2 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/35 text-xs font-mono text-orange-200 inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <Square className="w-3.5 h-3.5" />
          Close Round
        </button>
        <button
          type="button"
          onClick={() => void onAction(round, 'end')}
          className="col-span-2 sm:col-span-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-mono text-rose-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <StopCircle className="w-3.5 h-3.5" />
          End Round (Auto-Submit &amp; Lock All Attempts)
        </button>
      </div>
    </div>
  );
}
