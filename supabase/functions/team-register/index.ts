import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const GENERIC_BAD_REQUEST = 'Invalid registration request.';
const RATE_LIMIT_ERROR = 'Too many registration attempts from your network. Please try again later.';
const GENERIC_SERVER_ERROR = 'Unable to process registration request.';

const MAX_BODY_BYTES = 8192;
const REG_WINDOW_SECONDS = 60 * 60;
const REG_BLOCK_SECONDS = 60 * 60;
const MAX_REG_ATTEMPTS_PER_IP = 10;

const TEAM_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_CHARS_REGEX = /^[+\d\s().-]+$/;
const IPV4_REGEX =
  /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6_REGEX = /^[0-9a-fA-F:.]{2,45}$/;

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

function isValidIpLiteral(candidate: string): boolean {
  if (!candidate || candidate.length > 45) return false;
  if (IPV4_REGEX.test(candidate)) return true;
  if (candidate.includes(':') && IPV6_REGEX.test(candidate)) return true;
  return false;
}

/**
 * Extracts a trusted client IP strictly from runtime-guaranteed sources
 * (never from spoofable forwarding headers).
 */
function extractTrustedClientIp(req: Request, info: Deno.ServeHandlerInfo): string | null {
  const cfIp = req.headers.get('cf-connecting-ip')?.trim() ?? '';
  if (isValidIpLiteral(cfIp)) {
    return cfIp;
  }

  if (info?.remoteAddr && info.remoteAddr.transport === 'tcp') {
    const peerIp = info.remoteAddr.hostname?.trim() ?? '';
    if (isValidIpLiteral(peerIp)) {
      return peerIp;
    }
  }

  return null;
}

async function hmacIpKey(ip: string, secretMaterial: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secretMaterial),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    enc.encode(`bughunt2026:ip-register-limit:${ip}`)
  );
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function readBoundedJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  const contentType = req.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('application/json')) {
    return null;
  }

  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (!Number.isFinite(declaredLength) || declaredLength > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
  }

  if (!req.body) return null;

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    totalBytes += value.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder().decode(merged);
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

function hasControlChars(val: string): boolean {
  for (let i = 0; i < val.length; i++) {
    const code = val.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function escapeLikePattern(val: string): string {
  return val.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function generateTeamId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += TEAM_ID_ALPHABET[bytes[i] % TEAM_ID_ALPHABET.length];
  }
  return `BH26-${code}`;
}

function generateSyntheticAuthEmail(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `team_${hex}@teams.bughunt2026.local`;
}

interface SanitizedMember {
  name: string;
  email: string;
  role: string;
}

interface ValidatedPayload {
  teamName: string;
  collegeName: string;
  leaderName: string;
  leaderEmail: string;
  leaderPhone: string;
  members: SanitizedMember[];
  password: string;
}

function validatePayload(body: Record<string, unknown>): {
  ok: true;
  data: ValidatedPayload;
} | {
  ok: false;
  error: string;
} {
  const teamName = typeof body.team_name === 'string' ? body.team_name.trim() : '';
  const collegeName = typeof body.college_name === 'string' ? body.college_name.trim() : '';
  const leaderName = typeof body.leader_name === 'string' ? body.leader_name.trim() : '';
  const leaderEmail = typeof body.leader_email === 'string' ? body.leader_email.trim() : '';
  const leaderPhone = typeof body.leader_phone === 'string' ? body.leader_phone.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (teamName.length < 2 || teamName.length > 80 || hasControlChars(teamName)) {
    return { ok: false, error: 'Team name must be between 2 and 80 valid characters.' };
  }
  if (collegeName.length < 2 || collegeName.length > 150 || hasControlChars(collegeName)) {
    return { ok: false, error: 'College name must be between 2 and 150 valid characters.' };
  }
  if (leaderName && (leaderName.length < 2 || leaderName.length > 100 || hasControlChars(leaderName))) {
    return { ok: false, error: 'Team leader name must be between 2 and 100 valid characters.' };
  }
  if (
    leaderEmail &&
    (leaderEmail.length > 160 || !EMAIL_REGEX.test(leaderEmail) || hasControlChars(leaderEmail))
  ) {
    return { ok: false, error: 'Please provide a valid team leader email address.' };
  }

  if (leaderPhone) {
    const digitsCount = leaderPhone.replace(/\D/g, '').length;
    if (
      leaderPhone.length < 6 ||
      leaderPhone.length > 25 ||
      digitsCount < 7 ||
      !PHONE_CHARS_REGEX.test(leaderPhone)
    ) {
      return { ok: false, error: 'Please provide a valid team leader phone number.' };
    }
  }

  if (password.trim().length < 8 || password.length < 8 || password.length > 256) {
    return { ok: false, error: 'Password must be between 8 and 256 characters.' };
  }

  const rawMembers = body.members === undefined ? [] : body.members;
  if (!Array.isArray(rawMembers) || rawMembers.length > 1) {
    return { ok: false, error: 'Each team may have at most 2 members (Team Leader + 1 Member).' };
  }

  const members: SanitizedMember[] = [];
  for (let i = 0; i < rawMembers.length; i++) {
    const item = rawMembers[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Each team member entry must be an object.' };
    }
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const email = typeof rec.email === 'string' ? rec.email.trim() : '';

    // Skip completely empty optional rows
    if (!name && !email) continue;

    if (name.length < 2 || name.length > 100 || hasControlChars(name)) {
      return {
        ok: false,
        error: `Team member #${i + 1} name must be between 2 and 100 valid characters.`,
      };
    }
    if (email && (email.length > 160 || !EMAIL_REGEX.test(email) || hasControlChars(email))) {
      return {
        ok: false,
        error: `Team member #${i + 1} has an invalid email address.`,
      };
    }

    members.push({
      name,
      email,
      role: 'Member',
    });
  }

  return {
    ok: true,
    data: {
      teamName,
      collegeName,
      leaderName,
      leaderEmail,
      leaderPhone,
      members,
      password,
    },
  };
}

interface TeamRow {
  id: string;
  user_id: string;
  team_id: string;
  auth_email: string;
  team_name: string;
  college_name: string;
  leader_name: string;
  leader_email: string;
  leader_phone: string;
  members: unknown;
  round1_score: number;
  round2_score: number;
  manual_adjustment: number;
  adjustment_note: string | null;
  total_score: number;
  created_at: string;
  updated_at: string;
}

function buildSanitizedTeam(row: TeamRow) {
  return {
    id: row.id,
    team_id: row.team_id,
    team_name: row.team_name,
    college_name: row.college_name,
    leader_name: row.leader_name,
    leader_email: row.leader_email,
    leader_phone: row.leader_phone,
    members: row.members,
    round1_score: row.round1_score,
    round2_score: row.round2_score,
    manual_adjustment: row.manual_adjustment,
    adjustment_note: row.adjustment_note ?? '',
    total_score: row.total_score,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

Deno.serve(async (req: Request, info: Deno.ServeHandlerInfo) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  let serviceClient: ReturnType<typeof createClient> | null = null;
  let createdUserId: string | null = null;
  let insertedTeamId: string | null = null;

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const rateLimitSecret = Deno.env.get('RATE_LIMIT_SECRET')?.trim();

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      console.error('Missing core Supabase environment variables in team-register');
      return jsonResponse(
        { error: 'Registration service is not configured on the server.' },
        500
      );
    }

    if (!rateLimitSecret || rateLimitSecret.length < 32) {
      console.error('Missing or weak RATE_LIMIT_SECRET in team-register');
      return jsonResponse(
        { error: 'Server configuration error: RATE_LIMIT_SECRET secret is missing or invalid.' },
        500
      );
    }

    let body: Record<string, unknown> | null = null;
    try {
      body = await readBoundedJsonBody(req);
    } catch (err) {
      if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
        return jsonResponse({ error: GENERIC_BAD_REQUEST }, 413);
      }
      return jsonResponse({ error: GENERIC_BAD_REQUEST }, 400);
    }

    if (!body) {
      return jsonResponse({ error: GENERIC_BAD_REQUEST }, 400);
    }

    serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Enforce IP rate limiting before heavy validation/DB work; fail closed if IP unavailable
    const clientIp = extractTrustedClientIp(req, info);
    if (!clientIp) {
      console.error('Missing trusted client IP source');
      return jsonResponse(
        { error: 'Unable to verify your client network address. Please try again.' },
        503
      );
    }

    const ipKey = `reg_ip:${await hmacIpKey(clientIp, rateLimitSecret)}`;
    const { data: rateData, error: rateError } = await serviceClient.rpc(
      'consume_team_registration_attempt',
      {
        p_ip_key: ipKey,
        p_max_attempts: MAX_REG_ATTEMPTS_PER_IP,
        p_window_seconds: REG_WINDOW_SECONDS,
        p_block_seconds: REG_BLOCK_SECONDS,
      }
    );

    if (rateError || typeof rateData?.allowed !== 'boolean') {
      console.error('consume_team_registration_attempt failed:', rateError);
      const isMissingRpc =
        rateError?.code === 'PGRST202' ||
        (rateError?.message ?? '').includes('consume_team_registration_attempt');
      return jsonResponse(
        {
          error: isMissingRpc
            ? 'Database registration rate-limit function is missing. Apply migration 003_team_registration_hardening.sql.'
            : 'Registration rate-limit check failed. Please verify database setup.',
        },
        503
      );
    }

    if (!rateData.allowed) {
      return jsonResponse({ error: RATE_LIMIT_ERROR }, 429);
    }

    // Validate all inputs on the server
    const validation = validatePayload(body);
    if (!validation.ok) {
      return jsonResponse({ error: validation.error }, 400);
    }
    const input = validation.data;

    // Prevent duplicate team names and duplicate leader emails (exact case-insensitive match)
    const { data: dupNameRows, error: dupNameErr } = await serviceClient
      .from('teams')
      .select('id')
      .ilike('team_name', escapeLikePattern(input.teamName))
      .limit(1);

    if (dupNameErr) {
      console.error('Duplicate team_name check failed:', dupNameErr);
      const detail = [dupNameErr.code, dupNameErr.message].filter(Boolean).join(': ');
      return jsonResponse(
        {
          error: detail
            ? `Unable to verify team name availability (${detail}).`
            : 'Unable to verify team name availability.',
        },
        503
      );
    }
    if ((dupNameRows?.length ?? 0) > 0) {
      return jsonResponse(
        { error: `Team name "${input.teamName}" is already registered.` },
        409
      );
    }

    if (input.leaderEmail) {
      const { data: dupEmailRows, error: dupEmailErr } = await serviceClient
        .from('teams')
        .select('id')
        .ilike('leader_email', escapeLikePattern(input.leaderEmail))
        .limit(1);

      if (dupEmailErr) {
        console.error('Duplicate leader_email check failed:', dupEmailErr);
        const detail = [dupEmailErr.code, dupEmailErr.message].filter(Boolean).join(': ');
        return jsonResponse(
          {
            error: detail
              ? `Unable to verify leader email availability (${detail}).`
              : 'Unable to verify leader email availability.',
          },
          503
        );
      }
      if ((dupEmailRows?.length ?? 0) > 0) {
        return jsonResponse(
          { error: 'A team with this team leader email is already registered.' },
          409
        );
      }
    }

    // Generate synthetic internal auth email & create Supabase Auth user (hashed password only)
    const syntheticAuthEmail = generateSyntheticAuthEmail();
    const { data: createdAuth, error: createAuthErr } = await serviceClient.auth.admin.createUser({
      email: syntheticAuthEmail,
      password: input.password,
      email_confirm: true,
      user_metadata: {
        role: 'team',
        team_name: input.teamName,
      },
    });

    if (createAuthErr || !createdAuth.user?.id) {
      console.error('auth.admin.createUser failed:', createAuthErr);
      const authMsg = createAuthErr?.message ?? '';
      const isValidationErr =
        (createAuthErr as { status?: number } | null)?.status === 422 ||
        /password|weak|length|character/i.test(authMsg);
      return jsonResponse(
        {
          error: isValidationErr && authMsg
            ? authMsg
            : 'Unable to create team authentication credentials.',
        },
        isValidationErr ? 400 : 500
      );
    }

    createdUserId = createdAuth.user.id;
    let insertedTeam: TeamRow | null = null;

    // Insert team row with collision-safe unique Team ID generation
    for (let attempt = 0; attempt < 5; attempt++) {
      const generatedTeamId = generateTeamId();
      const { data: rawInserted, error: insertErr } = await serviceClient
        .from('teams')
        .insert({
          user_id: createdUserId,
          team_id: generatedTeamId,
          auth_email: syntheticAuthEmail,
          team_name: input.teamName,
          college_name: input.collegeName,
          leader_name: input.leaderName,
          leader_email: input.leaderEmail,
          leader_phone: input.leaderPhone,
          members: input.members,
        })
        .select(
          'id, user_id, team_id, auth_email, team_name, college_name, leader_name, leader_email, leader_phone, members, round1_score, round2_score, manual_adjustment, adjustment_note, total_score, created_at, updated_at'
        )
        .single();

      if (!insertErr && rawInserted) {
        insertedTeam = rawInserted as TeamRow;
        insertedTeamId = insertedTeam.id;
        break;
      }

      const pgCode = (insertErr as { code?: string } | null)?.code;
      const errMsg = insertErr?.message ?? '';

      // Retry only if the generated random team_id collided
      if (
        pgCode === '23505' &&
        (errMsg.includes('teams_team_id_key') || errMsg.includes('team_id'))
      ) {
        continue;
      }

      // Clean up auth user on any failure to avoid orphan accounts
      console.error('teams insert failed:', insertErr);
      await serviceClient.auth.admin.deleteUser(createdUserId).catch(() => undefined);
      createdUserId = null;

      if (
        pgCode === '23505' &&
        (errMsg.includes('idx_teams_team_name_lower') || errMsg.includes('teams_team_name_key'))
      ) {
        return jsonResponse(
          { error: `Team name "${input.teamName}" is already registered.` },
          409
        );
      }
      if (pgCode === '23505' && errMsg.includes('idx_teams_leader_email_lower')) {
        return jsonResponse(
          { error: 'A team with this team leader email is already registered.' },
          409
        );
      }
      if (pgCode === '23514' || pgCode === '23502') {
        return jsonResponse(
          { error: 'Team registration data failed database validation.' },
          400
        );
      }
      return jsonResponse(
        { error: 'Unable to save team registration to the database.' },
        500
      );
    }

    if (!insertedTeam) {
      await serviceClient.auth.admin.deleteUser(createdUserId).catch(() => undefined);
      createdUserId = null;
      return jsonResponse(
        { error: 'Unable to assign a unique Team ID. Please try again.' },
        500
      );
    }

    // Issue authenticated session for the newly registered team
    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: signInData, error: signInErr } = await authClient.auth.signInWithPassword({
      email: syntheticAuthEmail,
      password: input.password,
    });

    if (
      signInErr ||
      !signInData.session ||
      !signInData.user ||
      signInData.user.id !== insertedTeam.user_id
    ) {
      console.error('Post-registration signInWithPassword failed:', signInErr);
      // Roll back DB & Auth record so the team is not left without their Team ID
      await serviceClient.from('teams').delete().eq('id', insertedTeam.id);
      insertedTeamId = null;
      await serviceClient.auth.admin.deleteUser(createdUserId).catch(() => undefined);
      createdUserId = null;
      return jsonResponse(
        {
          error: signInErr?.message
            ? `Team sign-in verification failed: ${signInErr.message}`
            : 'Unable to create authenticated session for the new team.',
        },
        500
      );
    }

    // Registration succeeded; disable catch-block rollback before returning
    insertedTeamId = null;
    createdUserId = null;

    return jsonResponse(
      {
        session: {
          access_token: signInData.session.access_token,
          refresh_token: signInData.session.refresh_token,
          expires_in: signInData.session.expires_in,
          token_type: signInData.session.token_type,
        },
        team: buildSanitizedTeam(insertedTeam),
      },
      201
    );
  } catch {
    if (serviceClient) {
      if (insertedTeamId) {
        await serviceClient.from('teams').delete().eq('id', insertedTeamId).catch(() => undefined);
      }
      if (createdUserId) {
        await serviceClient.auth.admin.deleteUser(createdUserId).catch(() => undefined);
      }
    }
    return jsonResponse({ error: GENERIC_SERVER_ERROR }, 500);
  }
});
