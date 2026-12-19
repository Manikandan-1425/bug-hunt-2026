import { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';

interface CountdownTimerProps {
  endsAt: string | null;
  startedAt?: string | null;
  durationMinutes?: number;
  label?: string;
  onExpire?: () => void;
}

export function CountdownTimer({
  endsAt,
  startedAt,
  durationMinutes,
  label = 'Time Remaining',
  onExpire,
}: CountdownTimerProps) {
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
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
  }, [endsAt, startedAt, durationMinutes]);

  if (remainingMs === null) {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-700/80 text-xs font-mono text-slate-300">
        <Clock className="w-3.5 h-3.5 text-cyan-400" />
        <span>{durationMinutes ? `${String(durationMinutes).padStart(2, '0')}:00` : '--:--'}</span>
      </div>
    );
  }

  const totalSec = Math.ceil(remainingMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const formatted =
    hours > 0
      ? `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
      : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const isCritical = totalSec <= 120;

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
