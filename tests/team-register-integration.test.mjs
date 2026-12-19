import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const registerFnPath = path.join(ROOT, 'supabase', 'functions', 'team-register', 'index.ts');
const loginFnPath = path.join(ROOT, 'supabase', 'functions', 'team-login', 'index.ts');
const mig003Path = path.join(ROOT, 'supabase', 'migrations', '003_team_registration_hardening.sql');
const servicePath = path.join(ROOT, 'src', 'services', 'competitionService.ts');

const registerFn = fs.readFileSync(registerFnPath, 'utf8');
const loginFn = fs.readFileSync(loginFnPath, 'utf8');
const mig003 = fs.readFileSync(mig003Path, 'utf8');
const serviceSrc = fs.readFileSync(servicePath, 'utf8');

test('Migration 003 enforces case-insensitive uniqueness and service_role-only registration RPCs', () => {
  assert.match(mig003, /CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_team_name_lower\s+ON public\.teams \(lower\(team_name\)\);/);
  assert.match(mig003, /CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_leader_email_lower\s+ON public\.teams \(lower\(leader_email\)\);/);
  assert.match(mig003, /CREATE OR REPLACE FUNCTION public\.consume_team_registration_attempt\(/);
  assert.match(mig003, /SET search_path = public, pg_temp/);
  assert.match(
    mig003,
    /REVOKE ALL ON FUNCTION public\.consume_team_registration_attempt\(text, integer, integer, integer\)\s+FROM PUBLIC, anon, authenticated;/
  );
  assert.match(
    mig003,
    /GRANT EXECUTE ON FUNCTION public\.consume_team_registration_attempt\(text, integer, integer, integer\)\s+TO service_role;/
  );
  assert.match(
    mig003,
    /REVOKE ALL ON FUNCTION public\.complete_team_registration\(text, text, text, text, text, jsonb\)\s+FROM PUBLIC, anon, authenticated;/
  );
});

test('team-register enforces rate limiting, input validation, and no secret/email leakage', () => {
  assert.doesNotMatch(registerFn, /headers\.get\(['"]x-forwarded-for['"]\)/i);
  assert.doesNotMatch(registerFn, /headers\.get\(['"]x-real-ip['"]\)/i);
  assert.doesNotMatch(registerFn, /RATE_LIMIT_SECRET.*\?\?\s*serviceRoleKey/);
  assert.match(registerFn, /consume_team_registration_attempt/);
  assert.match(registerFn, /escapeLikePattern/);
  assert.match(registerFn, /auth\.admin\.createUser/);
  assert.match(registerFn, /auth\.admin\.deleteUser/);
  assert.match(registerFn, /if \(createdUserId\)/);
  assert.match(registerFn, /signInWithPassword/);

  const sanitizedFnMatch = registerFn.match(/function buildSanitizedTeam[\s\S]*?\n\}/);
  assert.ok(sanitizedFnMatch, 'buildSanitizedTeam must exist in team-register');
  assert.doesNotMatch(sanitizedFnMatch[0], /auth_email/);
  assert.doesNotMatch(sanitizedFnMatch[0], /user_id/);
  assert.doesNotMatch(sanitizedFnMatch[0], /password/);
});

test('team-register output and team-login lookup are 100% compatible', () => {
  const registerPage = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'RegisterPage.tsx'), 'utf8');
  assert.doesNotMatch(registerPage, /placeholder="Role/i);
  assert.doesNotMatch(registerPage, /updateMember\(idx,\s*'role'/);
  assert.match(serviceSrc, /role:\s*'Member'/);
  assert.match(registerFn, /BH26-\$\{code\}/);
  assert.match(registerFn, /@teams\.bughunt2026\.local/);
  assert.match(loginFn, /\.eq\('team_id', normalizedTeamId\)/);
  assert.match(serviceSrc, /supabase\.functions\.invoke\('team-register'/);
});
