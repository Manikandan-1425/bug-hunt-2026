
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { localStore } from '../lib/localStore';
import type {
  AdminUser,
  Announcement,
  AnnouncementPriority,
  LeaderboardEntry,
  QuestionAdmin,
  RegistrationPayload,
  Round,
  RoundStatus,
  RoundSubmission,
  RoundWorkspace,
  SubmitRoundResult,
  Team,
} from '../types/competition';

const TEAM_SAFE_COLUMNS =
  'id, team_id, team_name, college_name, leader_name, leader_email, leader_phone, members, round1_score, round2_score, manual_adjustment, adjustment_note, total_score, created_at, updated_at';

function requireSupabase() {
  if (!supabase) {
    throw new Error(
      'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your .env file.'
    );
  }
  return supabase;
}

export const competitionService = {
  // ---------------- PUBLIC READS ----------------

  async getRounds(): Promise<Round[]> {
    if (!isSupabaseConfigured || !supabase) {
      return localStore.getRounds();
    }

    // Best-effort server-side expiry sync so expired active rounds never appear open on refresh
    await supabase.rpc('sync_expired_rounds').then(
      () => undefined,
      () => undefined
    );

    const { data, error } = await supabase
      .from('rounds')
      .select('*')
      .order('id', { ascending: true });

    if (error) throw new Error(error.message);
    return (data ?? []) as Round[];
  },

  async syncExpiredRounds(): Promise<void> {
    if (!isSupabaseConfigured || !supabase) {
      localStore.syncExpiredRounds();
      return;
    }
    await supabase.rpc('sync_expired_rounds');
  },

  async getAnnouncements(): Promise<Announcement[]> {
    if (!isSupabaseConfigured || !supabase) {
      return localStore.getAnnouncements();
    }

    const { data, error } = await supabase
      .from('announcements')
      .select('*')
      .order('pinned', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) throw new Error(error.message);
    return (data ?? []) as Announcement[];
  },

  async getPublicLeaderboard(): Promise<LeaderboardEntry[]> {
    if (!isSupabaseConfigured || !supabase) {
      return localStore.getLeaderboard();
    }

    const { data, error } = await supabase.rpc('get_public_leaderboard');

    if (error) throw new Error(error.message);
    return (data ?? []) as LeaderboardEntry[];
  },

  // ---------------- TEAM AUTH & PROFILE ----------------

  async registerTeam(payload: RegistrationPayload): Promise<Team> {
    if (!isSupabaseConfigured || !supabase) {
      return localStore.registerTeam(payload);
    }

    await supabase.auth.signOut();

    const cleanMembers = payload.members
      .filter((m) => m.name.trim().length > 0)
      .map((m) => ({
        name: m.name.trim(),
        email: m.email.trim(),
        role: 'Member',
      }));

    const { data, error } = await supabase.functions.invoke('team-register', {
      body: {
        team_name: payload.teamName.trim(),
        college_name: payload.collegeName.trim(),
        leader_name: payload.leaderName.trim(),
        leader_email: payload.leaderEmail.trim(),
        leader_phone: payload.leaderPhone.trim(),
        members: cleanMembers,
        password: payload.password,
      },
    });

    if (error) {
      let message =
        error.message && error.message !== 'Edge Function returned a non-2xx status code'
          ? error.message
          : 'Unable to complete team registration.';
      const errCtx = (error as { context?: Response }).context;

      if (errCtx && typeof errCtx.text === 'function') {
        try {
          const rawText = (await errCtx.text()).trim();
          if (rawText) {
            try {
              const parsed = JSON.parse(rawText) as { error?: string; message?: string; msg?: string };
              const extracted = parsed?.error || parsed?.message || parsed?.msg;
              if (extracted) {
                message = extracted;
              }
            } catch {
              if (!rawText.startsWith('<') && rawText.length <= 300) {
                message = rawText;
              }
            }
          }
        } catch {
          // Keep extracted error.message fallback
        }
      }

      throw new Error(message);
    }

    const resPayload = data as {
      session?: { access_token: string; refresh_token: string };
      team?: Team;
      error?: string;
    } | null;

    if (
      !resPayload?.session?.access_token ||
      !resPayload?.session?.refresh_token ||
      !resPayload?.team
    ) {
      throw new Error(
        resPayload?.error ?? 'Unable to complete team registration.'
      );
    }

    const { error: sessionError } = await supabase.auth.setSession({
      access_token: resPayload.session.access_token,
      refresh_token: resPayload.session.refresh_token,
    });

    if (sessionError) {
      throw new Error(
        'Team registered, but failed to establish authenticated session.'
      );
    }

    return resPayload.team;
  },

  async loginTeam(teamId: string, password: string): Promise<Team> {
    if (!isSupabaseConfigured || !supabase) {
      return localStore.loginTeam(teamId, password);
    }

    const normalizedId = teamId.trim().toUpperCase();

    const { data, error } = await supabase.functions.invoke('team-login', {
      body: {
        team_id: normalizedId,
        password,
      },
    });

    if (error) {
      let message = 'Invalid Team ID or password.';
      const errCtx = (error as { context?: Response }).context;

      if (errCtx && typeof errCtx.json === 'function') {
        try {
          const parsed = (await errCtx.json()) as { error?: string };
          if (parsed?.error) message = parsed.error;
        } catch {
          // Keep generic message
        }
      }

      throw new Error(message);
    }

    const payload = data as {
      session?: { access_token: string; refresh_token: string };
      team?: Team;
      error?: string;
    } | null;

    if (
      !payload?.session?.access_token ||
      !payload?.session?.refresh_token ||
      !payload?.team
    ) {
      throw new Error(
        payload?.error ?? 'Invalid Team ID or password.'
      );
    }

    const { error: sessionError } = await supabase.auth.setSession({
      access_token: payload.session.access_token,
      refresh_token: payload.session.refresh_token,
    });

    if (sessionError) {
      throw new Error('Unable to establish authenticated session.');
    }

    return payload.team;
  },

  async getCurrentTeamProfile(): Promise<Team | null> {
    if (!isSupabaseConfigured || !supabase) {
      return localStore.getCurrentTeam();
    }

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError) throw new Error(authError.message);
    if (!user) return null;

    const { data, error } = await supabase
      .from('teams')
      .select(TEAM_SAFE_COLUMNS)
      .eq('user_id', user.id)
      .maybeSingle();

    if (error) throw new Error(error.message);

    return (data as Team) ?? null;
  },

  async getTeamSubmissions(teamUuid: string): Promise<RoundSubmission[]> {
    if (!isSupabaseConfigured || !supabase) {
      return localStore.getTeamSubmissions(teamUuid);
    }

    const { data, error } = await supabase
      .from('round_submissions')
      .select('*')
      .eq('team_uuid', teamUuid);

    if (error) throw new Error(error.message);
    return (data ?? []) as RoundSubmission[];
  },

  async getRoundWorkspace(
    teamUuid: string,
    roundId: 1 | 2
  ): Promise<RoundWorkspace> {
    if (!isSupabaseConfigured || !supabase) {
      return localStore.getRoundWorkspace(teamUuid, roundId);
    }

    const { data, error } = await supabase.rpc('get_round_workspace', {
      p_round_id: roundId,
    });

    if (error) throw new Error(error.message);
    return data as RoundWorkspace;
  },

  async saveTeamAnswer(
    teamUuid: string,
    roundId: 1 | 2,
    questionId: string,
    answerText: string
  ): Promise<string> {
    if (!isSupabaseConfigured || !supabase) {
      return localStore.saveTeamAnswer(
        teamUuid,
        roundId,
        questionId,
        answerText
      );
    }

    const { data, error } = await supabase.rpc('save_team_answer', {
      p_round_id: roundId,
      p_question_id: questionId,
      p_answer_text: answerText,
    });

    if (error) throw new Error(error.message);
    return data as string;
  },

  async submitRoundAttempt(
    teamUuid: string,
    roundId: 1 | 2
  ): Promise<SubmitRoundResult> {
    if (!isSupabaseConfigured || !supabase) {
      return localStore.submitRoundAttempt(teamUuid, roundId);
    }

    const { data, error } = await supabase.rpc('submit_round_attempt', {
      p_round_id: roundId,
    });

    if (error) throw new Error(error.message);
    return data as SubmitRoundResult;
  },

  async signOut(): Promise<void> {
    if (!isSupabaseConfigured || !supabase) {
      localStore.logoutTeam();
      return;
    }

    await supabase.auth.signOut();
  },

  // ---------------- ADMIN AUTH & OPERATIONS ----------------

  async loginAdmin(email: string, password: string): Promise<AdminUser> {
    const client = requireSupabase();

    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error || !data.user) {
      throw new Error(error?.message ?? 'Authentication failed.');
    }

    try {
      const admin = await this.getCurrentAdmin();

      if (!admin) {
        await client.auth.signOut();

        throw new Error(
          'This account does not have administrator privileges. Check the admin_users table.'
        );
      }

      return admin;
    } catch (verificationError) {
      await client.auth.signOut();

      if (verificationError instanceof Error) {
        throw verificationError;
      }

      throw new Error('Unable to verify administrator privileges.');
    }
  },

  async getCurrentAdmin(): Promise<AdminUser | null> {
    if (!isSupabaseConfigured || !supabase) {
      return null;
    }

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError) {
      throw new Error(
        `Admin authentication check failed: ${authError.message}`
      );
    }

    if (!user) return null;

    const { data, error } = await supabase
      .from('admin_users')
      .select('user_id, email, full_name')
      .eq('user_id', user.id)
      .maybeSingle();

    if (error) {
      throw new Error(
        `Admin permission verification failed: ${error.message}`
      );
    }

    if (!data) return null;

    return data as AdminUser;
  },

  async adminGetTeams(): Promise<Team[]> {
    const client = requireSupabase();

    const { data, error } = await client
      .from('teams')
      .select(TEAM_SAFE_COLUMNS)
      .order('total_score', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) throw new Error(error.message);

    return (data ?? []) as Team[];
  },

  async adminDeleteTeam(teamUuid: string): Promise<void> {
    const client = requireSupabase();

    const { error } = await client.rpc('admin_delete_team', {
      p_team_uuid: teamUuid,
    });

    if (error) throw new Error(error.message);
  },

  async adminUpdateTeamScores(
    teamUuid: string,
    round1Score: number,
    round2Score: number,
    manualAdjustment: number,
    adjustmentNote: string
  ): Promise<Team> {
    const client = requireSupabase();

    const { data, error } = await client.rpc('admin_update_team_scores', {
      p_team_uuid: teamUuid,
      p_round1_score: round1Score,
      p_round2_score: round2Score,
      p_manual_adjustment: manualAdjustment,
      p_adjustment_note: adjustmentNote,
    });

    if (error) throw new Error(error.message);

    return data as Team;
  },

  async adminRecalculateScores(
    roundId: number | null = null
  ): Promise<number> {
    const client = requireSupabase();

    const { data, error } = await client.rpc('admin_recalculate_scores', {
      p_round_id: roundId,
    });

    if (error) throw new Error(error.message);

    return (data as number) ?? 0;
  },

  async adminUpdateRound(
    roundId: 1 | 2,
    updates: Partial<{
      title: string;
      subtitle: string;
      description: string;
      status: RoundStatus;
      duration_minutes: number;
      max_score: number;
      starts_at: string | null;
      ends_at: string | null;
      closed_at: string | null;
      close_reason: 'manual' | 'expired' | null;
    }>
  ): Promise<Round> {
    const client = requireSupabase();

    const { data, error } = await client
      .from('rounds')
      .update(updates)
      .eq('id', roundId)
      .select()
      .single();

    if (error) throw new Error(error.message);

    return data as Round;
  },

  async adminGetQuestions(): Promise<QuestionAdmin[]> {
    const client = requireSupabase();

    const { data, error } = await client
      .from('questions')
      .select('*')
      .order('round_id', { ascending: true })
      .order('order_index', { ascending: true });

    if (error) throw new Error(error.message);

    return (data ?? []) as QuestionAdmin[];
  },

  async adminUpsertQuestion(
    question: Omit<QuestionAdmin, 'id' | 'created_at'> & {
      id?: string;
    }
  ): Promise<QuestionAdmin> {
    const client = requireSupabase();

    if (question.id) {
      const { id, ...rest } = question;

      const { data, error } = await client
        .from('questions')
        .update({
          ...rest,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw new Error(error.message);

      return data as QuestionAdmin;
    }

    const { data, error } = await client
      .from('questions')
      .insert(question)
      .select()
      .single();

    if (error) throw new Error(error.message);

    return data as QuestionAdmin;
  },

  async adminDeleteQuestion(questionId: string): Promise<void> {
    const client = requireSupabase();

    const { error } = await client
      .from('questions')
      .delete()
      .eq('id', questionId);

    if (error) throw new Error(error.message);
  },

  async adminCreateAnnouncement(
    title: string,
    body: string,
    priority: AnnouncementPriority,
    pinned: boolean
  ): Promise<Announcement> {
    const client = requireSupabase();

    const { data, error } = await client
      .from('announcements')
      .insert({
        title,
        body,
        priority,
        pinned,
      })
      .select()
      .single();

    if (error) throw new Error(error.message);

    return data as Announcement;
  },

  async adminDeleteAnnouncement(id: string): Promise<void> {
    const client = requireSupabase();

    const { error } = await client
      .from('announcements')
      .delete()
      .eq('id', id);

    if (error) throw new Error(error.message);
  },
};
