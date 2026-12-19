import { useEffect, useRef, useState } from 'react';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export type RealtimeConnectionState = 'connected' | 'reconnecting' | 'offline' | 'local';

export interface RealtimeTableWatch {
  table: string;
  event?: '*' | 'INSERT' | 'UPDATE' | 'DELETE';
  filter?: string;
}

interface UseRealtimeSyncOptions {
  channelKey: string;
  watches: RealtimeTableWatch[];
  enabled?: boolean;
  fallbackIntervalMs?: number;
  realtimeClient?: SupabaseClient | null;
  onSync: (reason: string) => void | Promise<void>;
}

/**
 * Manages a single deduplicated Supabase Realtime subscription with:
 * - Multi-table postgres_changes listeners
 * - Automatic reconnect with backoff when network drops or channel errors occur
 * - Immediate server state reconciliation upon reconnect / online recovery
 * - Periodic background polling fallback
 * - Local cross-tab BroadcastChannel/storage sync when running in preview mode
 */
export function useRealtimeSync({
  channelKey,
  watches,
  enabled = true,
  fallbackIntervalMs = 10000,
  realtimeClient,
  onSync,
}: UseRealtimeSyncOptions): { connectionState: RealtimeConnectionState } {
  const activeClient = realtimeClient === undefined ? supabase : realtimeClient;
  const [connectionState, setConnectionState] = useState<RealtimeConnectionState>(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 'offline';
    return isSupabaseConfigured && activeClient ? 'reconnecting' : 'local';
  });

  const onSyncRef = useRef(onSync);
  const watchesRef = useRef(watches);
  const watchesSignature = watches
    .map((w) => `${w.table}:${w.event ?? '*'}:${w.filter ?? ''}`)
    .join('|');

  useEffect(() => {
    onSyncRef.current = onSync;
  }, [onSync]);

  useEffect(() => {
    watchesRef.current = watches;
  }, [watches]);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let activeChannel: RealtimeChannel | null = null;
    let retryTimer: number | null = null;
    let retryAttempt = 0;

    const triggerSync = (reason: string) => {
      if (cancelled) return;
      void Promise.resolve(onSyncRef.current(reason)).catch(() => {
        // transient network failures will recover on next poll/reconnect
      });
    };

    const cleanupChannel = () => {
      if (activeChannel && activeClient) {
        const ch = activeChannel;
        activeChannel = null;
        void activeClient.removeChannel(ch);
      }
    };

    const clearRetryTimer = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const subscribeChannel = () => {
      if (cancelled || !isSupabaseConfigured || !activeClient) return;

      cleanupChannel();
      clearRetryTimer();

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setConnectionState('offline');
        return;
      }

      setConnectionState('reconnecting');

      // Remove any stale channel with identical topic before creating a fresh one
      const existing = activeClient
        .getChannels()
        .find((c) => c.topic === `realtime:${channelKey}`);
      if (existing) {
        void activeClient.removeChannel(existing);
      }

      let channel = activeClient.channel(channelKey);
      for (const watch of watchesRef.current) {
        channel = channel.on(
          'postgres_changes',
          {
            event: watch.event ?? '*',
            schema: 'public',
            table: watch.table,
            ...(watch.filter ? { filter: watch.filter } : {}),
          },
          () => {
            triggerSync(`realtime:${watch.table}`);
          }
        );
      }

      activeChannel = channel;

      channel.subscribe((status) => {
        if (cancelled || activeChannel !== channel) return;

        if (status === 'SUBSCRIBED') {
          retryAttempt = 0;
          setConnectionState('connected');
          // Fetch latest server state right after subscription/reconnection succeeds
          triggerSync('subscribed');
          return;
        }

        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
          setConnectionState(isOffline ? 'offline' : 'reconnecting');
          if (!isOffline && retryTimer === null) {
            const delayMs = Math.min(10000, 1500 * Math.pow(2, retryAttempt));
            retryAttempt = Math.min(retryAttempt + 1, 4);
            retryTimer = window.setTimeout(() => {
              retryTimer = null;
              subscribeChannel();
            }, delayMs);
          }
        }
      });
    };

    // Initial state fetch + subscription setup
    triggerSync('mount');
    if (isSupabaseConfigured && activeClient) {
      subscribeChannel();
    } else {
      setConnectionState('local');
    }

    // Periodic background polling fallback
    const pollTimer = window.setInterval(() => {
      triggerSync('fallback_poll');
    }, fallbackIntervalMs);

    const handleOnline = () => {
      if (isSupabaseConfigured && activeClient) {
        retryAttempt = 0;
        subscribeChannel();
      } else {
        setConnectionState('local');
      }
      triggerSync('online');
    };

    const handleOffline = () => {
      setConnectionState('offline');
    };

    const handleFocus = () => {
      triggerSync('focus');
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        triggerSync('visibility');
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleFocus);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    // Local preview cross-tab / same-tab sync listeners
    let bc: BroadcastChannel | null = null;
    const handleLocalEvent = () => triggerSync('local_event');
    const handleStorageEvent = (e: StorageEvent) => {
      if (!e.key || e.key.includes('bughunt2026')) {
        triggerSync('local_storage');
      }
    };

    window.addEventListener('bughunt2026_sync', handleLocalEvent);
    window.addEventListener('storage', handleStorageEvent);
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('bughunt2026_sync');
        bc.onmessage = () => triggerSync('broadcast_channel');
      } catch {
        bc = null;
      }
    }

    return () => {
      cancelled = true;
      clearRetryTimer();
      window.clearInterval(pollTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleFocus);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      window.removeEventListener('bughunt2026_sync', handleLocalEvent);
      window.removeEventListener('storage', handleStorageEvent);
      bc?.close();
      cleanupChannel();
    };
  }, [channelKey, watchesSignature, enabled, fallbackIntervalMs, activeClient]);

  return { connectionState };
}
