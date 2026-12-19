import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Award,
  CalendarClock,
  CheckCircle2,
  Code2,
  Cpu,
  Lock,
  LogIn,
  ShieldCheck,
  Terminal,
  Trophy,
  UserPlus,
} from 'lucide-react';
import { competitionService } from '../services/competitionService';
import type { Round } from '../types/competition';

const RULES = [
  {
    title: 'Team Composition',
    detail:
      'Each team may consist of 1 Team Leader and up to 3 additional members from the same college or institution. Multiple registrations for the same team name are blocked.',
  },
  {
    title: 'Unique Team Credential',
    detail:
      'Upon successful registration, the system assigns a unique Team ID paired with your chosen password. Store it safely — it is required for Team Login and is never shown publicly.',
  },
  {
    title: 'Two-Round Architecture (140 Max Marks)',
    detail:
      'Round 1 (Bug Spotter) carries 40 marks across 20 MCQs (2 marks each, 30 min). Round 2 (Output Master) carries 100 marks across 10 multiline output prediction questions (10 marks each, 30 min). All teams qualify for Round 2 with no elimination.',
  },
  {
    title: 'Auto-Save & Server-Side Grading',
    detail:
      'Every answer auto-saves continuously while a round is active. Final scores are calculated exclusively on the server upon submission; client-side tampering is impossible.',
  },
  {
    title: 'Tie-Breaker & Fair Play Policy',
    detail:
      'Ties in total score are broken by earliest final submission timestamp. Automated scraping, brute-forcing endpoints, or sharing challenge payloads across teams results in disqualification.',
  },
];

export function HomePage() {
  const [rounds, setRounds] = useState<Round[]>([]);

  useEffect(() => {
    void competitionService
      .getRounds()
      .then(setRounds)
      .catch(() => {
        // fallback gracefully if offline
      });
  }, []);

  const activeRound = rounds.find((r) => r.status === 'active');

  const scheduleItems = [
    {
      phase: 'Phase 01',
      window: 'Registration Open',
      title: 'Team Onboarding & Credential Issuance',
      detail: 'Register your squad, verify college details, and receive your unique Team ID.',
      status: 'Open',
    },
    {
      phase: 'Phase 02',
      window: `${rounds[0]?.duration_minutes ?? 30} Minutes • ${rounds[0]?.max_score ?? 40} Marks`,
      title: rounds[0]?.title ?? 'ROUND 1 – BUG SPOTTER',
      detail:
        rounds[0]?.description ??
        '20 MCQ challenges (8 Easy, 8 Medium, 4 Hard • 2 marks each) testing debugging precision.',
      status: rounds[0]?.status ?? 'upcoming',
    },
    {
      phase: 'Phase 03',
      window: `${rounds[1]?.duration_minutes ?? 30} Minutes • ${rounds[1]?.max_score ?? 100} Marks`,
      title: rounds[1]?.title ?? 'ROUND 2 – OUTPUT MASTER',
      detail:
        rounds[1]?.description ??
        '10 multiline output prediction challenges (3 Easy, 4 Medium, 3 Hard • 10 marks each). All teams qualify.',
      status: rounds[1]?.status ?? 'upcoming',
    },
    {
      phase: 'Phase 04',
      window: 'Post-Competition',
      title: 'Final Server Audit & Leaderboard Lock',
      detail: 'Final server-side score verification and official public leaderboard publication.',
      status: 'Scheduled',
    },
  ];

  return (
    <div className="pb-12">
      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-cyan-500/15">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-14 pb-20 lg:pt-20 lg:pb-24">
          <div className="grid lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-cyan-500/10 border border-cyan-400/30 text-xs font-mono text-cyan-300">
                <Activity className="w-3.5 h-3.5 text-cyan-400 animate-pulse" />
                {activeRound ? (
                  <span>LIVE NOW: {activeRound.title.toUpperCase()}</span>
                ) : (
                  <span>NATIONAL CYBERSECURITY &amp; DEBUGGING ARENA</span>
                )}
              </div>

              <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-white leading-[1.08]">
                BUG HUNT{' '}
                <span className="bg-gradient-to-r from-cyan-300 via-sky-400 to-blue-500 bg-clip-text text-transparent neon-text">
                  2026
                </span>
              </h1>

              <p className="text-base sm:text-lg text-slate-300 max-w-2xl leading-relaxed">
                Enter the high-intensity debugging and application security battlefield. Spot
                hidden bugs in Round 1 and predict exact console outputs in Round 2 across 30
                challenges (30 minutes each, no elimination) for a maximum score of{' '}
                <span className="text-cyan-300 font-semibold">140 marks</span>.
              </p>

              {/* Required Action Buttons */}
              <div className="flex flex-wrap items-center gap-3.5 pt-2">
                <Link
                  to="/register"
                  className="neon-btn px-6 py-3.5 rounded-xl font-semibold text-slate-950 inline-flex items-center gap-2 text-sm sm:text-base"
                >
                  <UserPlus className="w-4 h-4" />
                  Team Registration
                </Link>
                <Link
                  to="/login"
                  className="px-6 py-3.5 rounded-xl font-semibold text-cyan-200 bg-[#0b1530] hover:bg-[#101f44] border border-cyan-400/35 hover:border-cyan-300/60 transition-all inline-flex items-center gap-2 text-sm sm:text-base"
                >
                  <LogIn className="w-4 h-4 text-cyan-400" />
                  Team Login
                </Link>
                <Link
                  to="/leaderboard"
                  className="px-6 py-3.5 rounded-xl font-semibold text-slate-200 bg-slate-900/80 hover:bg-slate-800/90 border border-slate-700 hover:border-sky-400/40 transition-all inline-flex items-center gap-2 text-sm sm:text-base"
                >
                  <Trophy className="w-4 h-4 text-sky-400" />
                  Public Leaderboard
                </Link>
              </div>
            </div>

            {/* Cyber Terminal Overview Card */}
            <div className="lg:col-span-5">
              <div className="cyber-card-glow rounded-2xl p-6 space-y-5">
                <div className="flex items-center justify-between border-b border-cyan-500/15 pb-3.5">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-cyan-400" />
                    <span className="font-mono text-xs uppercase tracking-wider text-cyan-300">
                      Competition Telemetry
                    </span>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    SYSTEM ONLINE
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3.5">
                  <div className="rounded-xl bg-[#050a18] border border-slate-800 p-4">
                    <p className="text-xs font-mono text-slate-400 uppercase">Rounds</p>
                    <p className="font-display text-2xl font-bold text-white mt-1">02</p>
                    <p className="text-[11px] text-cyan-300/80 mt-0.5">No Elimination</p>
                  </div>
                  <div className="rounded-xl bg-[#050a18] border border-slate-800 p-4">
                    <p className="text-xs font-mono text-slate-400 uppercase">Max Marks</p>
                    <p className="font-display text-2xl font-bold text-cyan-300 mt-1">140</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">30 Challenges Total</p>
                  </div>
                  <div className="rounded-xl bg-[#050a18] border border-slate-800 p-4">
                    <p className="text-xs font-mono text-slate-400 uppercase">Auto-Save</p>
                    <p className="font-display text-lg font-bold text-emerald-300 mt-1">Enabled</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Zero Progress Loss</p>
                  </div>
                  <div className="rounded-xl bg-[#050a18] border border-slate-800 p-4">
                    <p className="text-xs font-mono text-slate-400 uppercase">Scoring</p>
                    <p className="font-display text-lg font-bold text-sky-300 mt-1">Server-Side</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Tamper-Proof RPC</p>
                  </div>
                </div>

                <div className="rounded-xl bg-cyan-950/25 border border-cyan-500/20 p-3.5 text-xs text-slate-300 flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <span>
                    Public homepage, registration, and leaderboard require no external OAuth login.
                    Teams sign in exclusively using their issued Team ID and password.
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Competition Information */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16">
        <div className="mb-8">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-cyan-400">
            Mission Briefing
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1">
            Competition Information
          </h2>
        </div>

        <div className="grid md:grid-cols-3 gap-6">
          <div className="cyber-card rounded-2xl p-6 space-y-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center">
              <Code2 className="w-5 h-5 text-cyan-300" />
            </div>
            <h3 className="font-display text-lg font-semibold text-white">
              Real-World Bug Hunting
            </h3>
            <p className="text-sm text-slate-300 leading-relaxed">
              Challenges mirror real engineering incidents: off-by-one memory bugs, async race
              conditions, SQL/XSS/SSRF vulnerabilities, and authentication bypasses across C,
              Python, JavaScript, and SQL.
            </p>
          </div>

          <div className="cyber-card rounded-2xl p-6 space-y-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-400/30 flex items-center justify-center">
              <Cpu className="w-5 h-5 text-sky-300" />
            </div>
            <h3 className="font-display text-lg font-semibold text-white">
              Two Non-Elimination Rounds
            </h3>
            <p className="text-sm text-slate-300 leading-relaxed">
              Round 1 (Bug Spotter) scores 20 MCQs for 40 marks in 30 minutes. Every registered
              team qualifies for Round 2 (Output Master): 10 output prediction challenges worth 100
              marks in 30 minutes (140 total marks).
            </p>
          </div>

          <div className="cyber-card rounded-2xl p-6 space-y-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-emerald-300" />
            </div>
            <h3 className="font-display text-lg font-semibold text-white">
              Zero-Trust Integrity
            </h3>
            <p className="text-sm text-slate-300 leading-relaxed">
              Answer keys never leave the database. Every team submission is graded atomically on
              the server, backed by continuous answer auto-saving and live countdown timers.
            </p>
          </div>
        </div>
      </section>

      {/* Competition Schedule */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-cyan-400">
              Event Timeline
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1 flex items-center gap-2.5">
              <CalendarClock className="w-7 h-7 text-cyan-400" />
              Competition Schedule
            </h2>
          </div>
          <Link
            to="/leaderboard"
            className="text-sm font-medium text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1.5"
          >
            View Live Standings →
          </Link>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {scheduleItems.map((item) => {
            const isActive = item.status === 'active' || item.status === 'Open';
            return (
              <div
                key={item.phase}
                className={`rounded-2xl p-5 flex flex-col justify-between gap-4 ${
                  isActive ? 'cyber-card-glow' : 'cyber-card'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-cyan-300">
                      {item.phase}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-mono uppercase border ${
                        item.status === 'active'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : item.status === 'completed'
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                            : 'bg-slate-800/80 text-slate-300 border-slate-700'
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <p className="text-xs font-mono text-sky-300/90">{item.window}</p>
                  <h3 className="font-display text-base font-semibold text-white">{item.title}</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">{item.detail}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Rules and Regulations */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16">
        <div className="mb-8">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-cyan-400">
            Code of Conduct
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1 flex items-center gap-2.5">
            <Award className="w-7 h-7 text-cyan-400" />
            Rules &amp; Regulations
          </h2>
        </div>

        <div className="cyber-card rounded-2xl p-6 sm:p-8 grid md:grid-cols-2 gap-6">
          {RULES.map((rule, idx) => (
            <div key={rule.title} className="flex items-start gap-4">
              <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0 font-mono text-xs font-bold text-cyan-300">
                0{idx + 1}
              </div>
              <div className="space-y-1">
                <h3 className="font-display font-semibold text-white flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
                  {rule.title}
                </h3>
                <p className="text-sm text-slate-300 leading-relaxed">{rule.detail}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
