import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Crown, Medal, RefreshCw, Search, Trophy, UserPlus, Wifi, WifiOff } from 'lucide-react';
import { useRealtimeSync } from '../hooks/useRealtimeSync';
import { competitionService } from '../services/competitionService';
import type { LeaderboardEntry } from '../types/competition';

export function PublicLeaderboardPage() {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadLeaderboard = useCallback(async () => {
    try {
      setError(null);
      const data = await competitionService.getPublicLeaderboard();
      setEntries(data);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch leaderboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  const { connectionState } = useRealtimeSync({
    channelKey: 'public-leaderboard-sync',
    enabled: autoRefresh,
    watches: [
      { table: 'leaderboard_signals' },
      { table: 'rounds' },
    ],
    fallbackIntervalMs: 15000,
    onSync: loadLeaderboard,
  });

  const filtered = entries.filter((e) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      e.team_name.toLowerCase().includes(q) ||
      e.college_name.toLowerCase().includes(q)
    );
  });

  const topThree = entries.slice(0, 3);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-cyan-400">
            Live Competition Standings
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-white mt-1 flex items-center gap-3">
            <Trophy className="w-8 h-8 text-cyan-400" />
            Public Leaderboard
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Official server-verified rankings out of 140 maximum marks. All teams compete across both rounds with no elimination.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-mono border ${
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
                  : 'Connecting...'}
          </span>
          <button
            type="button"
            onClick={() => setAutoRefresh((prev) => !prev)}
            className={`px-3.5 py-2 rounded-lg text-xs font-mono border transition-colors cursor-pointer ${
              autoRefresh
                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35'
                : 'bg-slate-900 text-slate-400 border-slate-700'
            }`}
          >
            Live Sync: {autoRefresh ? 'ON' : 'PAUSED'}
          </button>
          <button
            type="button"
            onClick={() => void loadLeaderboard()}
            className="px-3.5 py-2 rounded-lg text-xs font-mono bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
            Refresh
          </button>
          {lastUpdated && (
            <span className="text-xs font-mono text-slate-500">
              Updated {lastUpdated.toLocaleTimeString()}
            </span>
          )}
        </div>
      </div>

      {/* Top 3 Podium */}
      {topThree.length > 0 && (
        <div className="grid md:grid-cols-3 gap-5">
          {topThree.map((team, i) => {
            const medalColors = [
              'border-amber-400/50 bg-amber-500/10 text-amber-300',
              'border-slate-300/40 bg-slate-400/10 text-slate-200',
              'border-orange-400/40 bg-orange-500/10 text-orange-300',
            ];
            return (
              <div
                key={`${team.rank}-${team.team_name}`}
                className={`rounded-2xl p-5 space-y-3 ${
                  i === 0 ? 'cyber-card-glow' : 'cyber-card'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono border ${medalColors[i]}`}
                  >
                    {i === 0 ? <Crown className="w-3.5 h-3.5" /> : <Medal className="w-3.5 h-3.5" />}
                    Rank #{team.rank}
                  </span>
                  <span className="font-mono text-xs text-slate-400">
                    {team.total_score} / 140 pts
                  </span>
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold text-white truncate">
                    {team.team_name}
                  </h2>
                  <p className="text-xs text-slate-400 truncate mt-0.5">{team.college_name}</p>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800/80 text-center font-mono text-xs">
                  <div>
                    <p className="text-slate-500">R1</p>
                    <p className="text-slate-200 font-semibold">{team.round1_score}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">R2</p>
                    <p className="text-slate-200 font-semibold">{team.round2_score}</p>
                  </div>
                  <div>
                    <p className="text-cyan-400">TOTAL</p>
                    <p className="text-cyan-300 font-bold">{team.total_score}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Search & Table */}
      <div className="cyber-card rounded-2xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-cyan-500/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by team name or college..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#050a17] border border-slate-700/80 focus:border-cyan-400 focus:outline-none text-sm text-white placeholder:text-slate-500"
            />
          </div>
          <span className="text-xs font-mono text-slate-400">
            Showing {filtered.length} of {entries.length} registered teams
          </span>
        </div>

        {error && (
          <div className="p-6 text-sm text-rose-300 bg-rose-500/10 border-b border-rose-500/25">
            {error}
          </div>
        )}

        {loading ? (
          <div className="p-12 flex justify-center">
            <div className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center space-y-4">
            <p className="text-slate-400 text-sm">
              {entries.length === 0
                ? 'No teams have registered yet. Be the first squad on the board!'
                : 'No teams matched your search filter.'}
            </p>
            {entries.length === 0 && (
              <Link
                to="/register"
                className="neon-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-slate-950"
              >
                <UserPlus className="w-4 h-4" />
                Register a Team
              </Link>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#050a18] text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  <th className="py-3.5 px-5">Rank</th>
                  <th className="py-3.5 px-5">Team Name</th>
                  <th className="py-3.5 px-5 hidden sm:table-cell">College</th>
                  <th className="py-3.5 px-5 text-right">Round 1</th>
                  <th className="py-3.5 px-5 text-right">Round 2</th>
                  <th className="py-3.5 px-5 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-sm">
                {filtered.map((entry) => (
                  <tr
                    key={`${entry.rank}-${entry.team_name}`}
                    className="hover:bg-cyan-500/5 transition-colors"
                  >
                    <td className="py-3.5 px-5 font-mono font-bold text-cyan-300">
                      #{entry.rank}
                    </td>
                    <td className="py-3.5 px-5">
                      <div className="font-semibold text-white">{entry.team_name}</div>
                      <div className="text-xs text-slate-400 sm:hidden">{entry.college_name}</div>
                    </td>
                    <td className="py-3.5 px-5 text-slate-300 hidden sm:table-cell">
                      {entry.college_name}
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono text-slate-300">
                      {entry.round1_score}
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono text-slate-300">
                      {entry.round2_score}
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono font-bold text-cyan-300">
                      {entry.total_score}{' '}
                      <span className="text-slate-500 font-normal text-xs">/ 140</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
