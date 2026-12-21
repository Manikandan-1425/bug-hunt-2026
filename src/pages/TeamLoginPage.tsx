import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, KeyRound, LogIn, Shield } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { competitionService } from '../services/competitionService';

export function TeamLoginPage() {
  const { team, setTeam, revokedMessage, clearRevokedMessage } = useAuth();
  const navigate = useNavigate();
  const [teamId, setTeamId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (team) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    clearRevokedMessage();
    setSubmitting(true);
    try {
      const loggedIn = await competitionService.loginTeam(teamId, password);
      setTeam(loggedIn);
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const displayError = error ?? revokedMessage;

  return (
    <div className="max-w-md mx-auto px-4 sm:px-6 py-16">
      <div className="cyber-card-glow rounded-2xl p-7 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center mx-auto">
            <KeyRound className="w-6 h-6 text-cyan-300" />
          </div>
          <h1 className="font-display text-2xl font-bold text-white">Team Login</h1>
          <p className="text-xs text-slate-400">
            Enter the unique Team ID assigned during registration and your team password.
          </p>
        </div>

        {displayError && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-4 py-3 text-sm text-rose-200">
            {displayError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
              Team ID
            </span>
            <input
              type="text"
              required
              autoComplete="username"
              value={teamId}
              onChange={(e) =>
                setTeamId(
                  e.target.value
                    .replace(/\s+/g, '')
                    .replace(/[\u2010-\u2015\u2212]/g, '-')
                    .toUpperCase()
                )
              }
              placeholder="BH26-XXXXXX"
              className="w-full px-3.5 py-3 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm font-mono tracking-wider text-cyan-200 uppercase"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
              Password
            </span>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-3 pr-11 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-cyan-300 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="w-full neon-btn py-3 rounded-xl font-semibold text-slate-950 inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            {submitting ? 'Authenticating...' : 'Access Team Dashboard'}
          </button>
        </form>

        <div className="pt-4 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
          <Link to="/register" className="text-cyan-300 hover:underline">
            Register a new team →
          </Link>
          <Link to="/admin/login" className="text-slate-500 hover:text-slate-300 inline-flex items-center gap-1">
            <Shield className="w-3.5 h-3.5" />
            Admin
          </Link>
        </div>
      </div>
    </div>
  );
}
