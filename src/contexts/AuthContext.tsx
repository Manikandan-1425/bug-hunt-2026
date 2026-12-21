import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { adminSupabase, isSupabaseConfigured, supabase } from '../lib/supabase';
import { competitionService } from '../services/competitionService';
import type { AdminUser, Team } from '../types/competition';

interface AuthContextValue {
  loading: boolean;
  team: Team | null;
  admin: AdminUser | null;
  revokedMessage: string | null;
  clearRevokedMessage: () => void;
  setTeam: React.Dispatch<React.SetStateAction<Team | null>>;
  setAdmin: React.Dispatch<React.SetStateAction<AdminUser | null>>;
  refreshSession: () => Promise<void>;
  signOut: (scope?: 'team' | 'admin' | 'all') => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [team, setTeam] = useState<Team | null>(null);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [revokedMessage, setRevokedMessage] = useState<string | null>(null);
  const previousTeamIdRef = useRef<string | null>(null);
  const intentionalSignOutRef = useRef(false);

  useEffect(() => {
    previousTeamIdRef.current = team?.id ?? null;
  }, [team?.id]);

  const refreshSession = useCallback(async () => {
    try {
      const [adminRes, teamRes] = await Promise.allSettled([
        competitionService.getCurrentAdmin(),
        competitionService.getCurrentTeamProfile(),
      ]);

      if (adminRes.status === 'fulfilled') {
        setAdmin(adminRes.value);
      }

      if (teamRes.status === 'fulfilled') {
        const currentTeam = teamRes.value;
        const currentAdmin = adminRes.status === 'fulfilled' ? adminRes.value : null;

        if (!currentAdmin && currentTeam?.is_disabled) {
          setRevokedMessage(
            currentTeam.disabled_reason
              ? `Participant access revoked: ${currentTeam.disabled_reason}`
              : 'Participant access has been disabled by the administrator.'
          );
          intentionalSignOutRef.current = true;
          await competitionService.signOut().catch(() => undefined);
          setTeam(null);
          return;
        }

        if (!currentAdmin && !currentTeam && previousTeamIdRef.current && !intentionalSignOutRef.current) {
          setRevokedMessage(
            'Your team session is no longer active because the team was deleted or access was revoked by the administrator.'
          );
          await competitionService.signOut().catch(() => undefined);
        }

        intentionalSignOutRef.current = false;
        setTeam(currentTeam);
      }
    } catch {
      // preserve current session on unexpected errors; explicit SIGNED_OUT clears state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();

    if (!isSupabaseConfigured) return;

    const subscriptions: { unsubscribe: () => void }[] = [];

    if (supabase) {
      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT' || !session) {
          setTeam(null);
          setLoading(false);
          return;
        }
        void refreshSession();
      });
      subscriptions.push(subscription);
    }

    if (adminSupabase) {
      const {
        data: { subscription },
      } = adminSupabase.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT' || !session) {
          setAdmin(null);
          setLoading(false);
          return;
        }
        void refreshSession();
      });
      subscriptions.push(subscription);
    }

    return () => {
      for (const sub of subscriptions) {
        sub.unsubscribe();
      }
    };
  }, [refreshSession]);

  const signOut = useCallback(async (scope: 'team' | 'admin' | 'all' = 'all') => {
    intentionalSignOutRef.current = true;
    if (scope === 'team' || scope === 'all') {
      await competitionService.signOut();
      setTeam(null);
    }
    if (scope === 'admin' || scope === 'all') {
      await competitionService.signOutAdmin();
      setAdmin(null);
    }
  }, []);

  const clearRevokedMessage = useCallback(() => {
    setRevokedMessage(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        loading,
        team,
        admin,
        revokedMessage,
        clearRevokedMessage,
        setTeam,
        setAdmin,
        refreshSession,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
