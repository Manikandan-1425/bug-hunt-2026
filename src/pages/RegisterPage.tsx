import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  KeyRound,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { competitionService } from '../services/competitionService';
import type { Team } from '../types/competition';

interface MemberFormRow {
  name: string;
  email: string;
}

export function RegisterPage() {
  const { setTeam } = useAuth();
  const [teamName, setTeamName] = useState('');
  const [collegeName, setCollegeName] = useState('');
  const [leaderName, setLeaderName] = useState('');
  const [leaderEmail, setLeaderEmail] = useState('');
  const [leaderPhone, setLeaderPhone] = useState('');
  const [members, setMembers] = useState<MemberFormRow[]>([{ name: '', email: '' }]);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdTeam, setCreatedTeam] = useState<Team | null>(null);
  const [copied, setCopied] = useState(false);

  const addMember = () => {
    if (members.length >= 3) return;
    setMembers((prev) => [...prev, { name: '', email: '' }]);
  };

  const removeMember = (idx: number) => {
    setMembers((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateMember = (idx: number, field: keyof MemberFormRow, value: string) => {
    setMembers((prev) =>
      prev.map((m, i) => (i === idx ? { ...m, [field]: value } : m))
    );
  };

  const handleCopyId = async () => {
    if (!createdTeam) return;
    try {
      await navigator.clipboard.writeText(createdTeam.team_id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard blocked
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (teamName.trim().length < 2) {
      setError('Team name must be at least 2 characters.');
      return;
    }
    if (collegeName.trim().length < 2) {
      setError('Please enter your college or institution name.');
      return;
    }
    if (!leaderName.trim() || !leaderEmail.trim() || !leaderPhone.trim()) {
      setError('All team leader details (name, email, phone) are required.');
      return;
    }
    for (let i = 0; i < members.length; i++) {
      const mName = members[i].name.trim();
      const mEmail = members[i].email.trim();
      if (mEmail && !mName) {
        setError(`Please enter a full name for Member ${i + 1}.`);
        return;
      }
      if (mName && mName.length < 2) {
        setError(`Member ${i + 1} name must be at least 2 characters.`);
        return;
      }
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const team = await competitionService.registerTeam({
        teamName,
        collegeName,
        leaderName,
        leaderEmail,
        leaderPhone,
        members,
        password,
      });
      setTeam(team);
      setCreatedTeam(team);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete team registration.');
    } finally {
      setSubmitting(false);
    }
  };

  if (createdTeam) {
    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-14">
        <div className="cyber-card-glow rounded-2xl p-7 sm:p-10 space-y-6 text-center">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-7 h-7 text-emerald-300" />
          </div>

          <div className="space-y-2">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-emerald-300">
              Registration Confirmed
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
              Welcome, {createdTeam.team_name}!
            </h1>
            <p className="text-sm text-slate-300">
              Your squad has been registered for BUG HUNT 2026. Save your unique Team ID below —
              you will need it along with your password to sign in.
            </p>
          </div>

          <div className="rounded-2xl bg-[#040814] border border-cyan-400/45 p-6 space-y-3">
            <p className="font-mono text-xs uppercase tracking-widest text-slate-400">
              Assigned Unique Team ID
            </p>
            <div className="flex items-center justify-center gap-3 flex-wrap">
              <span className="font-mono text-3xl sm:text-4xl font-bold tracking-[0.15em] text-cyan-300 neon-text">
                {createdTeam.team_id}
              </span>
              <button
                type="button"
                onClick={handleCopyId}
                className="px-3 py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-200 text-xs font-mono inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy ID'}
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 p-4 text-left text-xs text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <span>
              For security, Team IDs are never displayed on the public homepage or public
              leaderboard. Store this ID safely before leaving this page.
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Link
              to="/dashboard"
              className="w-full sm:w-auto neon-btn px-6 py-3 rounded-xl font-semibold text-slate-950 inline-flex items-center justify-center gap-2"
            >
              Open Team Dashboard
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              to="/login"
              className="w-full sm:w-auto px-6 py-3 rounded-xl font-semibold text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-700 inline-flex items-center justify-center"
            >
              Go to Team Login
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
      <div className="mb-8 space-y-2">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-cyan-400">
          Squad Onboarding
        </p>
        <h1 className="font-display text-3xl font-bold text-white flex items-center gap-3">
          <UserPlus className="w-7 h-7 text-cyan-400" />
          Team Registration
        </h1>
        <p className="text-sm text-slate-400">
          Register your team for BUG HUNT 2026. A unique Team ID will be automatically generated
          upon submission.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="cyber-card rounded-2xl p-6 sm:p-8 space-y-8">
        {error && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        {/* Team Identity */}
        <section className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-white border-b border-slate-800 pb-2">
            1. Team &amp; Institution Details
          </h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Team Name *
              </span>
              <input
                type="text"
                required
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="e.g. ZeroDay Phantoms"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
                College / Institution *
              </span>
              <input
                type="text"
                required
                value={collegeName}
                onChange={(e) => setCollegeName(e.target.value)}
                placeholder="e.g. National Institute of Technology"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
              />
            </label>
          </div>
        </section>

        {/* Team Leader */}
        <section className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-white border-b border-slate-800 pb-2">
            2. Team Leader Details
          </h2>
          <div className="grid sm:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Leader Full Name *
              </span>
              <input
                type="text"
                required
                value={leaderName}
                onChange={(e) => setLeaderName(e.target.value)}
                placeholder="Alex Mercer"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Leader Email *
              </span>
              <input
                type="email"
                required
                value={leaderEmail}
                onChange={(e) => setLeaderEmail(e.target.value)}
                placeholder="alex@college.edu"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Leader Phone *
              </span>
              <input
                type="tel"
                required
                value={leaderPhone}
                onChange={(e) => setLeaderPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
              />
            </label>
          </div>
        </section>

        {/* Team Members */}
        <section className="space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <h2 className="font-display text-lg font-semibold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-cyan-400" />
              3. Team Members{' '}
              <span className="text-xs font-normal text-slate-400">(Up to 3 additional)</span>
            </h2>
            {members.length < 3 && (
              <button
                type="button"
                onClick={addMember}
                className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-xs font-mono text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Member
              </button>
            )}
          </div>

          {members.length === 0 ? (
            <p className="text-xs text-slate-400">
              Competing solo as Team Leader. Click "Add Member" if you have teammates.
            </p>
          ) : (
            <div className="space-y-3">
              {members.map((member, idx) => (
                <div
                  key={idx}
                  className="grid sm:grid-cols-12 gap-3 items-center p-3.5 rounded-xl bg-[#050a17] border border-slate-800"
                >
                  <input
                    type="text"
                    value={member.name}
                    onChange={(e) => updateMember(idx, 'name', e.target.value)}
                    placeholder={`Member ${idx + 1} Full Name`}
                    className="sm:col-span-5 px-3 py-2 rounded-lg bg-[#081024] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
                  />
                  <input
                    type="email"
                    value={member.email}
                    onChange={(e) => updateMember(idx, 'email', e.target.value)}
                    placeholder={`Member ${idx + 1} Email`}
                    className="sm:col-span-6 px-3 py-2 rounded-lg bg-[#081024] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
                  />
                  <button
                    type="button"
                    aria-label="Remove member"
                    onClick={() => removeMember(idx)}
                    className="sm:col-span-1 p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 flex justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Password */}
        <section className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-white border-b border-slate-800 pb-2 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-cyan-400" />
            4. Team Access Password
          </h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Password (min 8 chars) *
              </span>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Confirm Password *
              </span>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
              />
            </label>
          </div>
        </section>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-800">
          <p className="text-xs text-slate-400">
            Already have a Team ID?{' '}
            <Link to="/login" className="text-cyan-300 hover:underline">
              Sign in here
            </Link>
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="neon-btn px-7 py-3 rounded-xl font-semibold text-slate-950 disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Generating Team ID...' : 'Complete Team Registration'}
          </button>
        </div>
      </form>
    </div>
  );
}
