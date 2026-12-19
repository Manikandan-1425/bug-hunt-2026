import { useEffect, useRef, useState } from 'react';
import { Clock, PauseCircle } from 'lucide-react';
import type { RoundStatus } from '../types/competition';

interface CountdownTimerProps {
  endsAt: string | null;
  startedAt?: string | null;
  durationMinutes?: number;
  status?: RoundStatus;
  remainingSeconds?: number | null;
  label?: string;
  onExpire?: () => void;
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CountdownTimer({
  endsAt,
  startedAt,
  durationMinutes,
  status = 'active',
  remainingSeconds,
  label = 'Time Remaining',
  onExpire,
}: CountdownTimerProps) {
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    if (status === 'paused') {
      const frozenSec =
        typeof remainingSeconds === 'number'
          ? Math.max(0, remainingSeconds)
          : durationMinutes
            ? durationMinutes * 60
            : 0;
      setRemainingMs(frozenSec * 1000);
      return;
    }

    if (status === 'completed') {
      setRemainingMs(0);
      return;
    }

    if (status === 'upcoming') {
      setRemainingMs(null);
      return;
    }

    let targetMs: number | null = null;
    if (endsAt) {
      targetMs = new Date(endsAt).getTime();
    } else if (startedAt && durationMinutes) {
      targetMs = new Date(startedAt).getTime() + durationMinutes * 60 * 1000;
    }

    if (!targetMs || Number.isNaN(targetMs)) {
      setRemainingMs(null);
      return;
    }

    const maxDurationMs =
      durationMinutes && durationMinutes > 0 ? durationMinutes * 60 * 1000 : null;

    let firedExpire = false;
    const tick = () => {
      let diff = Math.max(0, targetMs! - Date.now());
      if (maxDurationMs !== null) {
        diff = Math.min(diff, maxDurationMs);
      }
      setRemainingMs(diff);
      if (diff === 0 && !firedExpire) {
        firedExpire = true;
        onExpireRef.current?.();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [endsAt, startedAt, durationMinutes, status, remainingSeconds]);

  if (status === 'paused') {
    const pausedSec =
      typeof remainingSeconds === 'number'
        ? remainingSeconds
        : durationMinutes
          ? durationMinutes * 60
          : 0;
    return (
      <div className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-lg border font-mono text-sm bg-amber-500/15 border-amber-500/45 text-amber-200">
        <PauseCircle className="w-4 h-4 text-amber-400" />
        <span className="text-[11px] uppercase tracking-wider text-amber-300/80 hidden sm:inline">
          {label} (Paused):
        </span>
        <span className="font-bold tracking-wider">{formatClock(pausedSec)}</span>
      </div>
    );
  }

  if (remainingMs === null) {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-700/80 text-xs font-mono text-slate-300">
        <Clock className="w-3.5 h-3.5 text-cyan-400" />
        <span>{durationMinutes ? `${String(durationMinutes).padStart(2, '0')}:00` : '--:--'}</span>
      </div>
    );
  }

  const totalSec = Math.ceil(remainingMs / 1000);
  const formatted = formatClock(totalSec);
  const isCritical = totalSec <= 120 && status === 'active';

  return (
    <div
      className={`inline-flex items-center gap-2.5 px-3.5 py-2 rounded-lg border font-mono text-sm ${
        isCritical
          ? 'bg-rose-500/15 border-rose-500/50 text-rose-200 animate-pulse'
          : 'bg-cyan-500/10 border-cyan-500/35 text-cyan-200'
      }`}
    >
      <Clock className={`w-4 h-4 ${isCritical ? 'text-rose-400' : 'text-cyan-400'}`} />
      <span className="text-[11px] uppercase tracking-wider text-slate-400 hidden sm:inline">
        {label}:
      </span>
      <span className="font-bold tracking-wider">{formatted}</span>
    </div>
  );
}
