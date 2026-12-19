import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  Bell,
  CheckCircle2,
  Copy,
  Check,
  Lock,
  Play,
  RefreshCw,
  Terminal,
  Trophy,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { competitionService } from '../services/competitionService';
import type {
  Announcement,
  Round,
  RoundSubmission,
  SubmitRoundResult,
} from '../types/competition';
import { CountdownTimer } from '../components/CountdownTimer';
import { RoundArena } from '../components/RoundArena';

export function TeamDashboardPage() {
  const { team, refreshSession } = useAuth();
  const [rounds, setRounds] = useState<Round[]>([]);
  const [submissions, setSubmissions] = useState<RoundSubmission[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [activeArenaRound, setActiveArenaRound] = useState<1 | 2 | null>(null);
  const [lastSubmitBanner, setLastSubmitBanner] = useState<SubmitRoundResult | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadDashboardData = useCallback(async () => {
    if (!team) return;
    try {
      const [r, s, a] = await Promise.all([
        competitionService.getRounds(),
        competitionService.getTeamSubmissions(team.id),
        competitionService.getAnnouncements(),
      ]);
      setRounds(r);
      setSubmissions(s);
      setAnnouncements(a);
    } finally {
      setLoading(false);
    }
  }, [team]);

  useEffect(() => {
    void loadDashboardData();

    const timer = window.setInterval(() => {
      void loadDashboardData();
    }, 10000);

    if (!isSupabaseConfigured || !supabase) {
      return () => window.clearInterval(timer);
    }

    const channel = supabase
      .channel('team-rounds-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rounds' },
        () => {
          void loadDashboardData();
        }
      )
      .subscribe();

    return () => {
      window.clearInterval(timer);
      void supabase?.removeChannel(channel);
    };
  }, [loadDashboardData]);

  if (!team) return null;

  const isRoundOpen = (r: Round) =>
    r.status === 'active' && (!r.ends_at || new Date(r.ends_at).getTime() > Date.now());

  const activeRound = rounds.find(isRoundOpen);
  const activeSubmission = activeRound
    ? submissions.find((s) => s.round_id === activeRound.id)
    : undefined;

  const handleRoundExpired = () => {
    void competitionService.syncExpiredRounds().then(() => loadDashboardData());
  };

  const handleCopyTeamId = async () => {
    try {
      await navigator.clipboard.writeText(team.team_id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleRoundSubmitted = async (result: SubmitRoundResult) => {
    setActiveArenaRound(null);
    setLastSubmitBanner(result);
    await refreshSession();
    await loadDashboardData();
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Top Status & Telemetry Bar */}
      <div className="cyber-card-glow rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="px-2.5 py-1 rounded-md bg-cyan-500/15 border border-cyan-400/35 font-mono text-xs text-cyan-300 inline-flex items-center gap-1.5">
              ID: {team.team_id}
              <button
                type="button"
                onClick={handleCopyTeamId}
                className="hover:text-white cursor-pointer"
                title="Copy Team ID"
              >
                {copiedId ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
              </button>
            </span>
            <span className="text-xs font-mono text-slate-400">{team.college_name}</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
            {team.team_name}
          </h1>
          <p className="text-xs text-slate-400">
            Team Leader: <span className="text-slate-200">{team.leader_name}</span> (
            {team.leader_email})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {activeRound && (
            <CountdownTimer
              endsAt={activeRound.ends_at}
              startedAt={activeSubmission?.started_at}
              durationMinutes={activeRound.duration_minutes}
              label={`R${activeRound.id} Timer`}
              onExpire={handleRoundExpired}
            />
          )}

          <div className="rounded-xl bg-[#040814] border border-cyan-500/30 px-5 py-3 text-right">
            <p className="font-mono text-[10px] uppercase tracking-widest text-slate-400">
              Total Score
            </p>
            <p className="font-display text-2xl font-bold text-cyan-300">
              {team.total_score} <span className="text-sm text-slate-500 font-normal">/ 140</span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              void refreshSession();
              void loadDashboardData();
            }}
            className="p-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
            title="Refresh Dashboard"
          >
            <RefreshCw className="w-4 h-4 text-cyan-400" />
          </button>
        </div>
      </div>

      {lastSubmitBanner && (
        <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400/40 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-sm text-emerald-100">
            <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0" />
            <span>
              <strong>Round {lastSubmitBanner.round_id} graded server-side!</strong> Scored{' '}
              <span className="font-mono font-bold text-white">{lastSubmitBanner.score} pts</span>.
              Updated total score:{' '}
              <span className="font-mono font-bold text-cyan-300">
                {lastSubmitBanner.total_score} / 140
              </span>
              .
            </span>
          </div>
          <Link
            to="/leaderboard"
            className="text-xs font-mono text-cyan-300 hover:underline inline-flex items-center gap-1"
          >
            <Trophy className="w-3.5 h-3.5" />
            Check Leaderboard
          </Link>
        </div>
      )}

      {/* Active Challenge Workspace */}
      {activeArenaRound !== null && (
        <RoundArena
          teamUuid={team.id}
          roundId={activeArenaRound}
          liveRound={rounds.find((r) => r.id === activeArenaRound)}
          onClose={() => setActiveArenaRound(null)}
          onSubmitted={handleRoundSubmitted}
          onRoundStateChange={loadDashboardData}
        />
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        {/* Competition Rounds */}
        <div className="lg:col-span-8 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-bold text-white flex items-center gap-2">
              <Terminal className="w-5 h-5 text-cyan-400" />
              Competition Rounds
            </h2>
            <span className="text-xs font-mono text-slate-400">
              R1: {team.round1_score}/40 • R2: {team.round2_score}/100 • All teams qualify for Round 2
              {team.manual_adjustment !== 0 && ` • Adj: ${team.manual_adjustment > 0 ? '+' : ''}${team.manual_adjustment}`}
            </span>
          </div>

          {loading ? (
            <div className="cyber-card rounded-2xl p-8 flex justify-center">
              <div className="w-7 h-7 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-5">
              {rounds.map((round) => {
                const sub = submissions.find((s) => s.round_id === round.id);
                const isSubmitted = sub?.status === 'submitted';
                const isActive = isRoundOpen(round);
                const effectiveStatus =
                  round.status === 'active' && !isActive ? 'completed' : round.status;
                const roundScore = round.id === 1 ? team.round1_score : team.round2_score;

                return (
                  <div
                    key={round.id}
                    className={`rounded-2xl p-6 flex flex-col justify-between gap-5 ${
                      isActive ? 'cyber-card-glow' : 'cyber-card'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs uppercase text-cyan-300">
                          Round 0{round.id}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono uppercase border ${
                            isSubmitted
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                              : isActive
                                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-400/40'
                                : 'bg-slate-800 text-slate-400 border-slate-700'
                          }`}
                        >
                          {isSubmitted ? 'Submitted' : effectiveStatus === 'completed' ? 'Closed' : effectiveStatus}
                        </span>
                      </div>

                      <div>
                        <h3 className="font-display text-lg font-bold text-white">
                          {round.title}
                        </h3>
                        <p className="text-xs text-sky-300/90 mt-0.5">{round.subtitle}</p>
                      </div>

                      <p className="text-xs text-slate-400 leading-relaxed">{round.description}</p>

                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800/80 text-center font-mono text-xs">
                        <div>
                          <p className="text-slate-500">Duration</p>
                          <p className="text-slate-200">{round.duration_minutes}m</p>
                        </div>
                        <div>
                          <p className="text-slate-500">Max</p>
                          <p className="text-slate-200">{round.max_score} pts</p>
                        </div>
                        <div>
                          <p className="text-slate-500">Score</p>
                          <p className="text-cyan-300 font-bold">{roundScore}</p>
                        </div>
                      </div>
                    </div>

                    {isActive && !isSubmitted ? (
                      <button
                        type="button"
                        onClick={() => setActiveArenaRound(round.id)}
                        className="w-full neon-btn py-2.5 rounded-xl text-sm font-semibold text-slate-950 inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Play className="w-4 h-4" />
                        {sub ? 'Resume Round' : 'Enter Round Arena'}
                      </button>
                    ) : isSubmitted ? (
                      <button
                        type="button"
                        onClick={() => setActiveArenaRound(round.id)}
                        className="w-full py-2.5 rounded-xl text-sm font-medium text-emerald-200 bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/30 inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Award className="w-4 h-4" />
                        View Submitted Answers
                      </button>
                    ) : (
                      <div className="w-full py-2.5 rounded-xl text-xs font-mono text-slate-400 bg-slate-900/80 border border-slate-800 inline-flex items-center justify-center gap-2">
                        <Lock className="w-3.5 h-3.5" />
                        {effectiveStatus === 'paused'
                          ? 'Paused by Admin'
                          : effectiveStatus === 'completed'
                            ? 'Round Closed'
                            : 'Waiting for Admin Start'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Team Roster */}
          <div className="cyber-card rounded-2xl p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-cyan-400" />
              Team Roster
            </h2>
            <div className="grid sm:grid-cols-2 gap-3 text-sm">
              <div className="p-3.5 rounded-xl bg-[#050a18] border border-cyan-500/25">
                <span className="font-mono text-[10px] uppercase text-cyan-400">Team Leader</span>
                <p className="font-semibold text-white mt-0.5">{team.leader_name}</p>
                <p className="text-xs text-slate-400">{team.leader_email}</p>
                <p className="text-xs text-slate-500 font-mono mt-0.5">{team.leader_phone}</p>
              </div>
              {team.members.map((m, idx) => (
                <div key={idx} className="p-3.5 rounded-xl bg-[#050a18] border border-slate-800">
                  <span className="font-mono text-[10px] uppercase text-slate-400">
                    {m.role || `Member ${idx + 1}`}
                  </span>
                  <p className="font-semibold text-white mt-0.5">{m.name}</p>
                  {m.email && <p className="text-xs text-slate-400">{m.email}</p>}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Announcements Column */}
        <aside className="lg:col-span-4 space-y-4">
          <h2 className="font-display text-xl font-bold text-white flex items-center gap-2">
            <Bell className="w-5 h-5 text-cyan-400" />
            Announcements
          </h2>

          <div className="space-y-3">
            {announcements.length === 0 ? (
              <div className="cyber-card rounded-2xl p-6 text-xs text-slate-400">
                No announcements posted yet.
              </div>
            ) : (
              announcements.map((ann) => (
                <div
                  key={ann.id}
                  className={`rounded-2xl p-4 space-y-2 border ${
                    ann.priority === 'urgent'
                      ? 'bg-rose-500/10 border-rose-500/35'
                      : ann.priority === 'warning'
                        ? 'bg-amber-500/10 border-amber-500/30'
                        : 'cyber-card'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-cyan-300">
                      {ann.pinned ? 'PINNED • ' : ''}
                      {ann.priority}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      {new Date(ann.created_at).toLocaleDateString()}
                    </span>
                  </div>
                  <h3 className="font-display font-semibold text-sm text-white">{ann.title}</h3>
                  <p className="text-xs text-slate-300 leading-relaxed">{ann.body}</p>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
