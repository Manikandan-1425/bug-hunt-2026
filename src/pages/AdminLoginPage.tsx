import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Lock, Shield, ShieldAlert } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured } from '../lib/supabase';
import { competitionService } from '../services/competitionService';

export function AdminLoginPage() {
  const { admin, setAdmin, setTeam } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (admin) {
    return <Navigate to="/admin" replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const adminUser = await competitionService.loginAdmin(email, password);
      setTeam(null);
      setAdmin(adminUser);
      navigate('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Administrator login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 sm:px-6 py-16">
      <div className="cyber-card-glow rounded-2xl p-7 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-xl bg-blue-500/15 border border-cyan-400/40 flex items-center justify-center mx-auto">
            <Shield className="w-6 h-6 text-cyan-300" />
          </div>
          <h1 className="font-display text-2xl font-bold text-white">Administrator Portal</h1>
          <p className="text-xs text-slate-400">
            Restricted access. Authenticate with an authorized Supabase administrator account.
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-4 text-xs text-amber-200 space-y-2">
            <p className="font-semibold flex items-center gap-1.5 text-amber-300">
              <ShieldAlert className="w-4 h-4" />
              Supabase Connection Required
            </p>
            <p className="leading-relaxed">
              For security, administrator credentials are never stored in client code. Connect your
              Supabase project in <code className="font-mono">.env</code>, run{' '}
              <code className="font-mono">supabase/migrations/001_initial_schema.sql</code>, and
              promote your admin account via <code className="font-mono">supabase/seed_admin.sql</code>.
            </p>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
              Admin Email
            </span>
            <input
              type="email"
              required
              disabled={!isSupabaseConfigured}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@organization.org"
              className="w-full px-3.5 py-3 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white disabled:opacity-50"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
              Password
            </span>
            <input
              type="password"
              required
              disabled={!isSupabaseConfigured}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3.5 py-3 rounded-xl bg-[#050a18] border border-slate-700 focus:border-cyan-400 focus:outline-none text-sm text-white disabled:opacity-50"
            />
          </label>

          <button
            type="submit"
            disabled={!isSupabaseConfigured || submitting}
            className="w-full neon-btn py-3 rounded-xl font-semibold text-slate-950 inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            <Lock className="w-4 h-4" />
            {submitting ? 'Verifying Clearance...' : 'Sign In as Administrator'}
          </button>
        </form>

        <div className="pt-4 border-t border-slate-800 text-center text-xs text-slate-500">
          <Link to="/" className="hover:text-cyan-300">
            ← Return to Public Homepage
          </Link>
        </div>
      </div>
    </div>
  );
}
