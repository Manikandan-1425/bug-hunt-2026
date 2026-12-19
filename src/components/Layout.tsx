import React, { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Bug, LogOut, Menu, Shield, Trophy, UserCheck, UserPlus, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured } from '../lib/supabase';

export function Layout({ children }: { children: React.ReactNode }) {
  const { team, admin, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const onAdminRoute = location.pathname.startsWith('/admin');
  const showAdminNav = Boolean(admin && (onAdminRoute || !team));
  const showTeamNav = Boolean(team && !showAdminNav);

  const handleLogout = async () => {
    await signOut(showAdminNav ? 'admin' : 'team');
    setMobileOpen(false);
    navigate('/');
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
      isActive
        ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
        : 'text-slate-300 hover:text-cyan-300 hover:bg-slate-800/50'
    }`;

  return (
    <div className="min-h-screen cyber-grid-bg flex flex-col">
      {!isSupabaseConfigured && (
        <div className="bg-amber-500/10 border-b border-amber-400/25 px-4 py-1.5 text-center text-xs text-amber-200">
          Preview Mode Active (Local Browser Storage) — Connect{' '}
          <code className="font-mono text-amber-300">VITE_SUPABASE_URL</code> &amp;{' '}
          <code className="font-mono text-amber-300">VITE_SUPABASE_ANON_KEY</code> in{' '}
          <code className="font-mono text-amber-300">.env</code> for production database &amp; admin auth.
        </div>
      )}

      <header className="sticky top-0 z-40 border-b border-cyan-500/15 bg-[#04070f]/85 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5 group shrink-0">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-cyan-400/20 to-blue-600/30 border border-cyan-400/40 flex items-center justify-center shadow-[0_0_16px_rgba(0,212,255,0.25)] group-hover:shadow-[0_0_24px_rgba(0,212,255,0.45)] transition-shadow">
              <Bug className="w-5 h-5 text-cyan-300" />
            </div>
            <div>
              <span className="font-display font-bold tracking-wider text-white text-base sm:text-lg">
                BUG HUNT <span className="text-cyan-400">2026</span>
              </span>
              <p className="hidden sm:block text-[10px] font-mono uppercase tracking-[0.2em] text-slate-400">
                Cybersecurity &amp; Debug Arena
              </p>
            </div>
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-1.5">
            <NavLink to="/" end className={navLinkClass}>
              Home
            </NavLink>
            <NavLink to="/leaderboard" className={navLinkClass}>
              <span className="inline-flex items-center gap-1.5">
                <Trophy className="w-4 h-4 text-cyan-400" />
                Leaderboard
              </span>
            </NavLink>

            {showTeamNav ? (
              <>
                <NavLink to="/dashboard" className={navLinkClass}>
                  <span className="inline-flex items-center gap-1.5">
                    <UserCheck className="w-4 h-4 text-emerald-400" />
                    Team Dashboard
                  </span>
                </NavLink>
                <button
                  onClick={handleLogout}
                  className="ml-1 px-3 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-rose-300 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/25 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out
                </button>
              </>
            ) : showAdminNav ? (
              <>
                <NavLink to="/admin" className={navLinkClass}>
                  <span className="inline-flex items-center gap-1.5">
                    <Shield className="w-4 h-4 text-cyan-400" />
                    Admin Console
                  </span>
                </NavLink>
                <button
                  onClick={handleLogout}
                  className="ml-1 px-3 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-rose-300 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/25 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" className={navLinkClass}>
                  Team Login
                </NavLink>
                <Link
                  to="/register"
                  className="ml-2 neon-btn px-4 py-2 rounded-lg text-sm font-semibold text-slate-950 inline-flex items-center gap-1.5"
                >
                  <UserPlus className="w-4 h-4" />
                  Register Team
                </Link>
              </>
            )}
          </nav>

          {/* Mobile toggle */}
          <button
            type="button"
            aria-label="Toggle Menu"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="md:hidden p-2 rounded-lg border border-slate-700/80 text-slate-300 hover:text-cyan-300 hover:border-cyan-500/40"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="md:hidden border-t border-cyan-500/15 bg-[#060b17] px-4 py-4 space-y-2">
            <NavLink to="/" end onClick={() => setMobileOpen(false)} className={`${navLinkClass({ isActive: false })} block`}>
              Home
            </NavLink>
            <NavLink to="/leaderboard" onClick={() => setMobileOpen(false)} className={`${navLinkClass({ isActive: false })} block`}>
              Public Leaderboard
            </NavLink>
            {showTeamNav ? (
              <>
                <NavLink to="/dashboard" onClick={() => setMobileOpen(false)} className={`${navLinkClass({ isActive: false })} block`}>
                  Team Dashboard
                </NavLink>
                <button
                  onClick={handleLogout}
                  className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-rose-300 hover:bg-rose-500/10"
                >
                  Sign Out
                </button>
              </>
            ) : showAdminNav ? (
              <>
                <NavLink to="/admin" onClick={() => setMobileOpen(false)} className={`${navLinkClass({ isActive: false })} block`}>
                  Admin Console
                </NavLink>
                <button
                  onClick={handleLogout}
                  className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-rose-300 hover:bg-rose-500/10"
                >
                  Sign Out
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" onClick={() => setMobileOpen(false)} className={`${navLinkClass({ isActive: false })} block`}>
                  Team Login
                </NavLink>
                <Link
                  to="/register"
                  onClick={() => setMobileOpen(false)}
                  className="block w-full text-center neon-btn px-4 py-2.5 rounded-lg text-sm font-semibold text-slate-950"
                >
                  Register Team
                </Link>
              </>
            )}
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-cyan-500/15 bg-[#04070f]/90 py-8 mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <Bug className="w-4 h-4 text-cyan-400" />
            <span className="font-mono text-slate-300">BUG HUNT 2026</span>
            <span>• Two-Round Cybersecurity &amp; Debugging Competition • 40 Questions • Max 140 Marks</span>
          </div>
          <div className="flex items-center gap-5">
            <Link to="/leaderboard" className="hover:text-cyan-300 transition-colors">
              Public Leaderboard
            </Link>
            <Link to="/register" className="hover:text-cyan-300 transition-colors">
              Register
            </Link>
            <Link to="/login" className="hover:text-cyan-300 transition-colors">
              Team Login
            </Link>
            <Link to="/admin/login" className="text-slate-500 hover:text-cyan-400 transition-colors inline-flex items-center gap-1">
              <Shield className="w-3.5 h-3.5" />
              Admin Portal
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
