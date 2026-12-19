import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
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
  signOut: () => Promise<void>;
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
      const [currentAdmin, currentTeam] = await Promise.all([
        competitionService.getCurrentAdmin(),
        competitionService.getCurrentTeamProfile(),
      ]);

      if (!currentAdmin && currentTeam?.is_disabled) {
        setRevokedMessage(
          currentTeam.disabled_reason
            ? `Participant access revoked: ${currentTeam.disabled_reason}`
            : 'Participant access has been disabled by the administrator.'
        );
        intentionalSignOutRef.current = true;
        await competitionService.signOut().catch(() => undefined);
        setAdmin(null);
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
      setAdmin(currentAdmin);
      setTeam(currentAdmin ? null : currentTeam);
    } catch {
      setAdmin(null);
      setTeam(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();

    if (!isSupabaseConfigured || !supabase) return;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session) {
        setAdmin(null);
        setTeam(null);
        setLoading(false);
        return;
      }
      void refreshSession();
    });

    return () => subscription.unsubscribe();
  }, [refreshSession]);

  const signOut = useCallback(async () => {
    intentionalSignOutRef.current = true;
    await competitionService.signOut();
    setTeam(null);
    setAdmin(null);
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
