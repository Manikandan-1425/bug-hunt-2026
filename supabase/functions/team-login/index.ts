import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const GENERIC_AUTH_ERROR = 'Invalid Team ID or password.';
const GENERIC_BAD_REQUEST = 'Invalid login request.';
const RATE_LIMIT_ERROR = 'Too many login attempts. Please wait a few minutes and try again.';
const GENERIC_SERVER_ERROR = 'Unable to process login request.';

const MAX_BODY_BYTES = 2048;
const MAX_TEAM_ID_LENGTH = 32;
const MAX_PASSWORD_LENGTH = 256;
const WINDOW_SECONDS = 15 * 60;
const BLOCK_SECONDS = 15 * 60;
const MAX_ATTEMPTS_PER_IP = 20;
const MAX_ATTEMPTS_PER_TEAM = 8;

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
 * Extracts a trusted client IP address strictly from sources guaranteed by the
 * Supabase / Deno runtime (never from client-spoofable forwarding headers like
 * X-Forwarded-For, X-Real-IP, or Fly-Client-IP):
 *   1. `cf-connecting-ip` (set and overwritten by Supabase's Cloudflare edge)
 *   2. `info.remoteAddr.hostname` (direct TCP socket peer in local/direct Deno runtime)
 * Returns null if neither trusted source yields a valid IP literal.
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

/**
 * Computes a keyed HMAC-SHA256 digest so stored IP keys cannot be reversed
 * via precomputed IPv4/IPv6 rainbow tables.
 */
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
    enc.encode(`bughunt2026:ip-rate-limit:${ip}`)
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

interface TeamLookupRow {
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

function buildSanitizedTeam(row: TeamLookupRow) {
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

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const rateLimitSecret = Deno.env.get('RATE_LIMIT_SECRET')?.trim();

    if (
      !supabaseUrl ||
      !supabaseAnonKey ||
      !serviceRoleKey ||
      !rateLimitSecret ||
      rateLimitSecret.length < 32
    ) {
      return jsonResponse({ error: GENERIC_SERVER_ERROR }, 500);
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

    const rawTeamId = typeof body.team_id === 'string' ? body.team_id : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const normalizedTeamId = rawTeamId.trim().toUpperCase();

    if (
      normalizedTeamId.length === 0 ||
      normalizedTeamId.length > MAX_TEAM_ID_LENGTH ||
      password.length === 0 ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      return jsonResponse({ error: GENERIC_AUTH_ERROR }, 401);
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const clientIp = extractTrustedClientIp(req, info);
    if (!clientIp) {
      // Fail closed rather than silently disabling IP-based protection or using one shared global bucket
      console.error('Missing trusted client IP source');
      return jsonResponse({ error: GENERIC_SERVER_ERROR }, 503);
    }

    const ipKey = `ip:${await hmacIpKey(clientIp, rateLimitSecret)}`;
    const teamKey = `team:${normalizedTeamId}`;

    // Atomic rate-limit check & slot consumption; fail closed on any DB error
    const { data: rateData, error: rateError } = await serviceClient.rpc(
      'consume_team_login_attempt',
      {
        p_ip_key: ipKey,
        p_team_key: teamKey,
        p_max_ip_attempts: MAX_ATTEMPTS_PER_IP,
        p_max_team_attempts: MAX_ATTEMPTS_PER_TEAM,
        p_window_seconds: WINDOW_SECONDS,
        p_block_seconds: BLOCK_SECONDS,
      }
    );

    if (rateError || typeof rateData?.allowed !== 'boolean') {
      return jsonResponse({ error: GENERIC_SERVER_ERROR }, 503);
    }

    if (!rateData.allowed) {
      return jsonResponse({ error: RATE_LIMIT_ERROR }, 429);
    }

    // Server-side Team ID -> auth_email lookup (fail closed on DB errors)
    const { data: rawTeamRecord, error: teamError } = await serviceClient
      .from('teams')
      .select(
        'id, user_id, team_id, auth_email, team_name, college_name, leader_name, leader_email, leader_phone, members, round1_score, round2_score, manual_adjustment, adjustment_note, total_score, created_at, updated_at'
      )
      .eq('team_id', normalizedTeamId)
      .maybeSingle();

    const teamRecord = rawTeamRecord as TeamLookupRow | null;

    if (teamError) {
      return jsonResponse({ error: GENERIC_SERVER_ERROR }, 503);
    }

    if (!teamRecord || !teamRecord.auth_email || !teamRecord.user_id) {
      return jsonResponse({ error: GENERIC_AUTH_ERROR }, 401);
    }

    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: signInData, error: signInError } = await authClient.auth.signInWithPassword({
      email: teamRecord.auth_email,
      password,
    });

    if (
      signInError ||
      !signInData.session ||
      !signInData.user ||
      signInData.user.id !== teamRecord.user_id
    ) {
      return jsonResponse({ error: GENERIC_AUTH_ERROR }, 401);
    }

    // Check whether the team has been disabled by an administrator (safe even prior to migration 008)
    const { data: statusRow } = await serviceClient
      .from('teams')
      .select('is_disabled, disabled_reason')
      .eq('id', teamRecord.id)
      .maybeSingle();

    if (statusRow && (statusRow as { is_disabled?: boolean }).is_disabled === true) {
      return jsonResponse(
        { error: 'Team access has been disabled by the administrator.' },
        403
      );
    }

    // Best-effort counter cleanup; do not leak DB internals if cleanup fails
    const { error: clearError } = await serviceClient.rpc('complete_team_login_attempt', {
      p_ip_key: ipKey,
      p_team_key: teamKey,
    });
    if (clearError) {
      console.error('Failed to clear login rate-limit counter');
    }

    return jsonResponse(
      {
        session: {
          access_token: signInData.session.access_token,
          refresh_token: signInData.session.refresh_token,
          expires_in: signInData.session.expires_in,
          token_type: signInData.session.token_type,
        },
        team: buildSanitizedTeam(teamRecord),
      },
      200
    );
  } catch {
    return jsonResponse({ error: GENERIC_SERVER_ERROR }, 500);
  }
});
