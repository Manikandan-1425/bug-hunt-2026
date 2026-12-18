import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const edgeFnPath = path.join(ROOT, 'supabase', 'functions', 'team-login', 'index.ts');
const mig001Path = path.join(ROOT, 'supabase', 'migrations', '001_initial_schema.sql');
const mig002Path = path.join(ROOT, 'supabase', 'migrations', '002_team_login_rate_limiting.sql');
const servicePath = path.join(ROOT, 'src', 'services', 'competitionService.ts');
const typesPath = path.join(ROOT, 'src', 'types', 'competition.ts');

const edgeFn = fs.readFileSync(edgeFnPath, 'utf8');
const mig001 = fs.readFileSync(mig001Path, 'utf8');
const mig002 = fs.readFileSync(mig002Path, 'utf8');
const serviceSrc = fs.readFileSync(servicePath, 'utf8');
const typesSrc = fs.readFileSync(typesPath, 'utf8');

test('Migration 002 defines both rate-limiting RPCs with strict service_role permissions', () => {
  assert.match(mig002, /CREATE OR REPLACE FUNCTION public\.consume_team_login_attempt\(/);
  assert.match(mig002, /CREATE OR REPLACE FUNCTION public\.complete_team_login_attempt\(/);
  assert.match(mig002, /SET search_path = public, pg_temp/);
  assert.match(
    mig002,
    /REVOKE ALL ON FUNCTION public\.consume_team_login_attempt\(text, text, integer, integer, integer, integer\)\s+FROM PUBLIC, anon, authenticated;/
  );
  assert.match(
    mig002,
    /GRANT EXECUTE ON FUNCTION public\.consume_team_login_attempt\(text, text, integer, integer, integer, integer\)\s+TO service_role;/
  );
  assert.match(
    mig002,
    /REVOKE ALL ON FUNCTION public\.complete_team_login_attempt\(text, text\)\s+FROM PUBLIC, anon, authenticated;/
  );
  assert.match(
    mig002,
    /GRANT EXECUTE ON FUNCTION public\.complete_team_login_attempt\(text, text\)\s+TO service_role;/
  );
  assert.match(mig002, /REVOKE ALL ON TABLE public\.login_rate_limits FROM PUBLIC, anon, authenticated;/);
});

test('Edge Function RPC parameters and return shape match Migration 002 exactly', () => {
  const expectedConsumeParams = [
    'p_ip_key',
    'p_team_key',
    'p_max_ip_attempts',
    'p_max_team_attempts',
    'p_window_seconds',
    'p_block_seconds',
  ];
  for (const param of expectedConsumeParams) {
    assert.ok(mig002.includes(param), `Missing ${param} in 002_team_login_rate_limiting.sql`);
    assert.ok(edgeFn.includes(`${param}:`), `Missing ${param} in team-login/index.ts`);
  }

  assert.match(mig002, /RETURN jsonb_build_object\('allowed', NOT v_any_blocked\);/);
  assert.match(edgeFn, /typeof rateData\?\.allowed !== 'boolean'/);
  assert.match(edgeFn, /!rateData\.allowed/);

  assert.match(edgeFn, /rpc\('complete_team_login_attempt',\s*\{\s*p_ip_key: ipKey,\s*p_team_key: teamKey/);
});

test('Edge Function rejects spoofable headers, enforces dedicated secret, and fails closed on null IP', () => {
  assert.doesNotMatch(edgeFn, /headers\.get\(['"]x-forwarded-for['"]\)/i);
  assert.doesNotMatch(edgeFn, /headers\.get\(['"]x-real-ip['"]\)/i);
  assert.doesNotMatch(edgeFn, /headers\.get\(['"]fly-client-ip['"]\)/i);
  assert.doesNotMatch(edgeFn, /RATE_LIMIT_SECRET.*\?\?\s*serviceRoleKey/);
  assert.match(edgeFn, /headers\.get\(['"]cf-connecting-ip['"]\)/);
  assert.match(edgeFn, /info\.remoteAddr\.transport === 'tcp'/);
  assert.match(edgeFn, /if \(!clientIp\)[\s\S]*?return jsonResponse\(\{ error: GENERIC_SERVER_ERROR \}, 503\)/);
  assert.match(mig002, /IF v_clean_ip_key IS NULL OR v_clean_team_key IS NULL THEN/);
});

test('Rate limit runs before team lookup and password auth, and user_id is verified then stripped', () => {
  const rateIdx = edgeFn.indexOf("rpc(\n      'consume_team_login_attempt'");
  const lookupIdx = edgeFn.indexOf(".from('teams')");
  const signInIdx = edgeFn.indexOf('.auth.signInWithPassword(');
  const uidCheckIdx = edgeFn.indexOf('signInData.user.id !== teamRecord.user_id');

  assert.ok(rateIdx > 0 && lookupIdx > rateIdx, 'Rate limiting must precede team lookup');
  assert.ok(signInIdx > lookupIdx, 'Team lookup must precede signInWithPassword');
  assert.ok(uidCheckIdx > signInIdx, 'user_id verification must follow signInWithPassword');

  const sanitizedFnMatch = edgeFn.match(/function buildSanitizedTeam[\s\S]*?\n\}/);
  assert.ok(sanitizedFnMatch, 'buildSanitizedTeam must exist');
  assert.doesNotMatch(sanitizedFnMatch[0], /auth_email/);
  assert.doesNotMatch(sanitizedFnMatch[0], /user_id/);
  assert.doesNotMatch(sanitizedFnMatch[0], /password/);
});

test('Frontend Team type and service do not request user_id or legacy get_team_login_email RPC', () => {
  assert.doesNotMatch(serviceSrc, /get_team_login_email/);
  assert.doesNotMatch(mig001, /CREATE OR REPLACE FUNCTION public\.get_team_login_email/);
  assert.match(mig001, /DROP FUNCTION IF EXISTS public\.get_team_login_email\(text\);/);
  const teamInterfaceMatch = typesSrc.match(/export interface Team \{[\s\S]*?\n\}/);
  assert.ok(teamInterfaceMatch);
  assert.doesNotMatch(teamInterfaceMatch[0], /\buser_id\b/);
  const safeColumnsMatch = serviceSrc.match(/const TEAM_SAFE_COLUMNS =[^;]+;/);
  assert.ok(safeColumnsMatch);
  assert.doesNotMatch(safeColumnsMatch[0], /\buser_id\b/);
});
