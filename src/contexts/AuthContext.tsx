import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { competitionService } from '../services/competitionService';
import type { AdminUser, Team } from '../types/competition';

interface AuthContextValue {
  loading: boolean;
  team: Team | null;
  admin: AdminUser | null;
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

  const refreshSession = useCallback(async () => {
    try {
      const [currentAdmin, currentTeam] = await Promise.all([
        competitionService.getCurrentAdmin(),
        competitionService.getCurrentTeamProfile(),
      ]);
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
    await competitionService.signOut();
    setTeam(null);
    setAdmin(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{ loading, team, admin, setTeam, setAdmin, refreshSession, signOut }}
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
