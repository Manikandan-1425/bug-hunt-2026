import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Code2,
  Loader2,
  Send,
  X,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { competitionService } from '../services/competitionService';
import type { Round, RoundWorkspace, SubmitRoundResult } from '../types/competition';
import { CountdownTimer } from './CountdownTimer';

interface RoundArenaProps {
  teamUuid: string;
  roundId: 1 | 2;
  liveRound?: Round;
  onClose: () => void;
  onSubmitted: (result: SubmitRoundResult) => void;
  onRoundStateChange?: () => void;
}

export function RoundArena({
  teamUuid,
  roundId,
  liveRound,
  onClose,
  onSubmitted,
  onRoundStateChange,
}: RoundArenaProps) {
  const [workspace, setWorkspace] = useState<RoundWorkspace | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const debounceTimers = useRef<Record<string, number>>({});
  const answersRef = useRef<Record<string, string>>({});
  const onRoundStateChangeRef = useRef(onRoundStateChange);
  const autoExpireTriggeredRef = useRef(false);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  useEffect(() => {
    onRoundStateChangeRef.current = onRoundStateChange;
  }, [onRoundStateChange]);

  useEffect(() => {
    if (workspace?.round.status === 'active') {
      autoExpireTriggeredRef.current = false;
    }
  }, [workspace?.round.ends_at, workspace?.round.status]);

  // Sync live round state pushed from TeamDashboardPage
  useEffect(() => {
    if (!liveRound) return;
    setWorkspace((prev) => (prev ? { ...prev, round: liveRound } : prev));
  }, [liveRound]);

  useEffect(() => {
    let active = true;
    const timers = debounceTimers.current;
    autoExpireTriggeredRef.current = false;
    setLoading(true);
    competitionService
      .getRoundWorkspace(teamUuid, roundId)
      .then((ws) => {
        if (!active) return;
        setWorkspace(ws);
        setAnswers(ws.answers ?? {});
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load round workspace.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    // Polling + Realtime sync inside the arena so Close Round locks editing immediately
    const syncRound = async () => {
      try {
        const rounds = await competitionService.getRounds();
        const latest = rounds.find((r) => r.id === roundId);
        if (!active || !latest) return;
        setWorkspace((prev) => (prev ? { ...prev, round: latest } : prev));
      } catch {
        // ignore transient errors
      }
    };

    const pollTimer = window.setInterval(() => {
      void syncRound();
    }, 10000);

    const channel =
      isSupabaseConfigured && supabase
        ? supabase
            .channel(`arena-round-${roundId}`)
            .on(
              'postgres_changes',
              {
                event: '*',
                schema: 'public',
                table: 'rounds',
                filter: `id=eq.${roundId}`,
              },
              () => {
                void syncRound();
                onRoundStateChangeRef.current?.();
              }
            )
            .subscribe()
        : null;

    return () => {
      active = false;
      window.clearInterval(pollTimer);
      if (channel && supabase) {
        void supabase.removeChannel(channel);
      }
      Object.values(timers).forEach((t) => window.clearTimeout(t));
    };
  }, [teamUuid, roundId]);

  const persistAnswer = useCallback(
    async (questionId: string, value: string) => {
      setSaveState('saving');
      try {
        const savedIso = await competitionService.saveTeamAnswer(
          teamUuid,
          roundId,
          questionId,
          value
        );
        setLastSavedAt(new Date(savedIso).toLocaleTimeString());
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    },
    [teamUuid, roundId]
  );

  const handleAnswerChange = (questionId: string, value: string, immediate = false) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));

    if (debounceTimers.current[questionId]) {
      window.clearTimeout(debounceTimers.current[questionId]);
    }

    if (immediate) {
      void persistAnswer(questionId, value);
    } else {
      setSaveState('saving');
      debounceTimers.current[questionId] = window.setTimeout(() => {
        void persistAnswer(questionId, value);
      }, 600);
    }
  };

  const handleFinalSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      // Flush any pending typed answers before submitting
      if (workspace) {
        const pendingKeys = Object.keys(debounceTimers.current);
        await Promise.all(
          pendingKeys.map(async (qId) => {
            window.clearTimeout(debounceTimers.current[qId]);
            delete debounceTimers.current[qId];
            await competitionService.saveTeamAnswer(
              teamUuid,
              roundId,
              qId,
              answersRef.current[qId] ?? ''
            );
          })
        );
      }

      const result = await competitionService.submitRoundAttempt(teamUuid, roundId);
      setConfirmSubmit(false);
      onSubmitted(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit round.');
      setSubmitting(false);
      setConfirmSubmit(false);
    }
  };

  const handleTimerExpire = useCallback(async () => {
    if (autoExpireTriggeredRef.current) return;
    autoExpireTriggeredRef.current = true;

    try {
      const pendingKeys = Object.keys(debounceTimers.current);
      await Promise.all(
        pendingKeys.map(async (qId) => {
          window.clearTimeout(debounceTimers.current[qId]);
          delete debounceTimers.current[qId];
          await competitionService
            .saveTeamAnswer(teamUuid, roundId, qId, answersRef.current[qId] ?? '')
            .catch(() => undefined);
        })
      );

      if (workspace?.submission?.status !== 'submitted' && workspace?.round.close_reason !== 'manual') {
        try {
          const result = await competitionService.submitRoundAttempt(teamUuid, roundId);
          await competitionService.syncExpiredRounds().catch(() => undefined);
          onSubmitted(result);
          return;
        } catch {
          // If round was already closed manually, just sync state
        }
      }

      await competitionService.syncExpiredRounds().catch(() => undefined);
      setWorkspace((prev) =>
        prev ? { ...prev, round: { ...prev.round, status: 'completed' } } : prev
      );
      onRoundStateChangeRef.current?.();
    } catch {
      // ignore transient expiry errors
    }
  }, [teamUuid, roundId, workspace?.submission?.status, workspace?.round.close_reason, onSubmitted]);

  if (loading) {
    return (
      <div className="cyber-card-glow rounded-2xl p-12 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
        <p className="text-sm font-mono text-slate-300">Loading Round {roundId} challenges...</p>
      </div>
    );
  }

  if (!workspace) {
    return (
      <div className="cyber-card rounded-2xl p-8 space-y-4">
        <p className="text-rose-300 text-sm">{error ?? 'Workspace unavailable.'}</p>
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-lg bg-slate-800 text-slate-200 text-sm cursor-pointer"
        >
          Back to Dashboard
        </button>
      </div>
    );
  }

  const isSubmitted = workspace.submission?.status === 'submitted';
  const isTimeExpired = Boolean(
    workspace.round.ends_at && Date.now() >= new Date(workspace.round.ends_at).getTime()
  );
  const isClosed = workspace.round.status === 'completed' || isTimeExpired;
  const isEditable = workspace.round.status === 'active' && !isClosed && !isSubmitted;
  const questions = workspace.questions;
  const currentQ = questions[activeIndex];
  const answeredCount = questions.filter((q) => (answers[q.id] ?? '').trim().length > 0).length;

  return (
    <div className="cyber-card-glow rounded-2xl overflow-hidden">
      {/* Arena Header */}
      <div className="px-5 py-4 bg-[#050b19] border-b border-cyan-500/20 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-xs uppercase px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              Round {workspace.round.id}
            </span>
            <h2 className="font-display text-lg font-bold text-white">
              {workspace.round.title}
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Answered {answeredCount} of {questions.length} • Max {workspace.round.max_score} pts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Auto-save indicator */}
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-700/80 text-xs font-mono">
            {saveState === 'saving' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
                <span className="text-cyan-300">Auto-saving...</span>
              </>
            ) : saveState === 'error' ? (
              <>
                <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                <span className="text-rose-300">Save failed — retrying on next edit</span>
              </>
            ) : (
              <>
                <Cloud className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-300">
                  {lastSavedAt ? `Saved ${lastSavedAt}` : 'Auto-save ready'}
                </span>
              </>
            )}
          </div>

          <CountdownTimer
            endsAt={workspace.round.ends_at}
            startedAt={workspace.submission?.started_at}
            durationMinutes={workspace.round.duration_minutes}
            onExpire={() => void handleTimerExpire()}
          />

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
            title="Exit Arena"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {error && (
        <div className="px-5 py-3 bg-rose-500/15 border-b border-rose-500/30 text-sm text-rose-200">
          {error}
        </div>
      )}

      {isClosed && !isSubmitted && (
        <div className="px-5 py-3.5 bg-rose-500/15 border-b border-rose-500/35 flex items-center justify-between text-sm text-rose-200">
          <span>
            {workspace.round.close_reason === 'manual'
              ? `Round ${roundId} has been closed by the administrator. Further answers and submissions are blocked.`
              : `Round ${roundId} time has ended (00:00). Submissions are now closed.`}
          </span>
          <span className="text-xs font-mono text-rose-300">Locked</span>
        </div>
      )}

      {isSubmitted && (
        <div className="px-5 py-3.5 bg-emerald-500/10 border-b border-emerald-500/25 flex items-center justify-between text-sm text-emerald-200">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            Round {roundId} submitted and server-graded:
            <strong className="font-mono text-white">
              {workspace.submission?.score ?? 0} / {workspace.round.max_score} pts
            </strong>
          </span>
          <span className="text-xs font-mono text-slate-400">Read-only mode</span>
        </div>
      )}

      {questions.length === 0 ? (
        <div className="p-10 text-center space-y-2 text-slate-400 text-sm">
          <p>No challenges have been published for Round {roundId} yet.</p>
          <p className="text-xs text-slate-500">
            The administrator must add questions for Round {roundId} in Admin Console → Questions (or run Migration 007 /{' '}
            <code className="font-mono text-cyan-300">supabase/seed_questions.sql</code>).
          </p>
        </div>
      ) : (
        <div className="grid lg:grid-cols-12">
          {/* Question Navigator Sidebar */}
          <aside className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-800 p-4 bg-[#040813] space-y-3">
            <p className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
              Challenge Matrix
            </p>
            <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-2 gap-2">
              {questions.map((q, idx) => {
                const isAnswered = (answers[q.id] ?? '').trim().length > 0;
                const isCurrent = idx === activeIndex;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className={`px-3 py-2 rounded-lg text-xs font-mono border text-left transition-all cursor-pointer flex items-center justify-between ${
                      isCurrent
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                        : isAnswered
                          ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                          : 'bg-slate-900/80 border-slate-800 text-slate-400 hover:border-slate-600'
                    }`}
                  >
                    <span>Q{idx + 1}</span>
                    <span className="text-[10px] opacity-75">{q.points}p</span>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Active Question Body */}
          <div className="lg:col-span-9 p-5 sm:p-7 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-xs font-mono bg-blue-500/15 text-sky-300 border border-blue-500/30">
                  {currentQ.category}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-mono uppercase border ${
                    currentQ.difficulty === 'hard'
                      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                      : currentQ.difficulty === 'medium'
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  {currentQ.difficulty}
                </span>
              </div>
              <span className="font-mono text-sm font-bold text-cyan-300">
                {currentQ.points} Points
              </span>
            </div>

            <div className="space-y-3">
              <h3 className="font-display text-xl font-bold text-white">
                {activeIndex + 1}. {currentQ.title}
              </h3>
              <p className="text-sm sm:text-base text-slate-200 leading-relaxed">
                {currentQ.prompt}
              </p>
            </div>

            {currentQ.code_snippet && (
              <div className="rounded-xl overflow-hidden border border-slate-800 bg-[#03060d]">
                <div className="px-4 py-2 bg-[#070d1d] border-b border-slate-800 flex items-center justify-between text-xs font-mono text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Code2 className="w-3.5 h-3.5 text-cyan-400" />
                    {currentQ.language ?? 'source'}
                  </span>
                  <span>Inspect carefully</span>
                </div>
                <pre className="p-4 text-xs sm:text-sm font-mono text-cyan-100 overflow-x-auto leading-relaxed">
                  <code>{currentQ.code_snippet}</code>
                </pre>
              </div>
            )}

            {/* Answer Input */}
            <div className="space-y-3">
              <p className="font-mono text-xs uppercase tracking-wider text-slate-400">
                Your Answer {isEditable && '(Auto-saved automatically)'}
              </p>

              {currentQ.question_type === 'mcq' && Array.isArray(currentQ.options) ? (
                <div className="space-y-2.5">
                  {currentQ.options.map((opt) => {
                    const selected = (answers[currentQ.id] ?? '') === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={!isEditable}
                        onClick={() => handleAnswerChange(currentQ.id, opt, true)}
                        className={`w-full text-left px-4 py-3.5 rounded-xl border text-sm transition-all flex items-center gap-3 ${
                          selected
                            ? 'bg-cyan-500/15 border-cyan-400 text-white shadow-[0_0_16px_rgba(0,212,255,0.2)]'
                            : 'bg-[#050a18] border-slate-800 text-slate-300 hover:border-slate-600'
                        } ${!isEditable ? 'opacity-75 cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        <span
                          className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            selected ? 'border-cyan-400 bg-cyan-400' : 'border-slate-600'
                          }`}
                        >
                          {selected && <span className="w-1.5 h-1.5 rounded-full bg-slate-950" />}
                        </span>
                        <span>{opt}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2">
                  <textarea
                    rows={6}
                    spellCheck={false}
                    disabled={!isEditable}
                    value={answers[currentQ.id] ?? ''}
                    onChange={(e) => handleAnswerChange(currentQ.id, e.target.value, false)}
                    placeholder={
                      'Enter exact console output line by line...\nWindows/Linux line endings and trailing whitespace are normalized automatically.'
                    }
                    className="w-full px-4 py-3 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm font-mono text-cyan-200 leading-relaxed resize-y disabled:opacity-70"
                  />
                  <p className="text-[11px] font-mono text-slate-500">
                    Preserve line breaks, internal spaces, and capitalization. Line endings and trailing whitespace are normalized automatically.
                  </p>
                </div>
              )}
            </div>

            {/* Footer Controls */}
            <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={activeIndex === 0}
                  onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Previous
                </button>
                <button
                  type="button"
                  disabled={activeIndex >= questions.length - 1}
                  onClick={() => setActiveIndex((i) => Math.min(questions.length - 1, i + 1))}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                >
                  Next
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {isEditable && (
                <button
                  type="button"
                  onClick={() => setConfirmSubmit(true)}
                  className="neon-btn px-5 py-2.5 rounded-xl text-sm font-semibold text-slate-950 inline-flex items-center gap-2 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  Submit Round {roundId}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirm Submission Modal */}
      {confirmSubmit && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="cyber-card-glow rounded-2xl max-w-md w-full p-6 space-y-5">
            <h3 className="font-display text-xl font-bold text-white">
              Submit Round {roundId}?
            </h3>
            <p className="text-sm text-slate-300 leading-relaxed">
              You have answered{' '}
              <strong className="text-cyan-300">
                {answeredCount} of {questions.length}
              </strong>{' '}
              challenges. Once submitted, your answers are locked and graded immediately on the
              server.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmSubmit(false)}
                className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleFinalSubmit()}
                className="neon-btn px-5 py-2 rounded-xl text-sm font-semibold text-slate-950 cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Grading Server-Side...' : 'Confirm & Submit'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
