import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);

// ---------------- Helper: Transpile & evaluate TS module in-memory ----------------
function loadTsModule(filePath, customRequire) {
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filePath,
  });
  const mod = { exports: {} };
  const dir = path.dirname(filePath);
  const resolvedRequire = (spec) => {
    if (customRequire) {
      return customRequire(spec);
    }
    if (spec.startsWith('.')) {
      const tsCandidate = path.resolve(dir, `${spec}.ts`);
      if (fs.existsSync(tsCandidate)) {
        return loadTsModule(tsCandidate);
      }
    }
    return require(spec);
  };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', transpiled.outputText);
  fn(mod.exports, resolvedRequire, mod, filePath, dir);
  return mod.exports;
}

// ---------------- 1. End-to-End Local Store Flow ----------------
test('E2E Local Mode: registration, Team ID generation, login, auto-save, grading, leaderboard', async () => {
  const memStorage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => memStorage.set(k, String(v)),
    removeItem: (k) => memStorage.delete(k),
    clear: () => memStorage.clear(),
  };

  const { localStore } = loadTsModule(path.join(ROOT, 'src', 'lib', 'localStore.ts'));

  // Register team 1
  const t1 = await localStore.registerTeam({
    teamName: 'Cyber Hawks',
    collegeName: 'MIT Institute',
    leaderName: 'Aarav Sharma',
    leaderEmail: 'aarav@mit.edu',
    leaderPhone: '+91 98765 43210',
    members: [{ name: 'Priya Nair', email: 'priya@mit.edu', role: 'Security Analyst' }],
    password: 'StrongPassword123!',
  });

  assert.match(t1.team_id, /^BH26-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
  assert.equal(t1.team_name, 'Cyber Hawks');
  assert.equal(t1.total_score, 0);

  // Duplicate team name & leader email blocked
  await assert.rejects(
    () =>
      localStore.registerTeam({
        teamName: 'cyber hawks',
        collegeName: 'Other',
        leaderName: 'Other',
        leaderEmail: 'other@mit.edu',
        leaderPhone: '9876543210',
        members: [],
        password: 'StrongPassword123!',
      }),
    /already registered/i
  );

  await assert.rejects(
    () =>
      localStore.registerTeam({
        teamName: 'Other Squad',
        collegeName: 'Other',
        leaderName: 'Other',
        leaderEmail: 'AARAV@MIT.EDU',
        leaderPhone: '9876543210',
        members: [],
        password: 'StrongPassword123!',
      }),
    /already registered/i
  );

  // Logout & test login (wrong password vs valid Team ID + password)
  localStore.logoutTeam();
  assert.equal(localStore.getCurrentTeam(), null);

  await assert.rejects(
    () => localStore.loginTeam(t1.team_id, 'WrongPassword!'),
    /Invalid Team ID or password/
  );

  const loggedIn = await localStore.loginTeam(t1.team_id.toLowerCase(), 'StrongPassword123!');
  assert.equal(loggedIn.team_id, t1.team_id);

  // Round 1 = 30m / 40 max, Round 2 = 60m / 100 max (140 total)
  const rounds = localStore.getRounds();
  assert.equal(rounds.find((r) => r.id === 1)?.duration_minutes, 30);
  assert.equal(rounds.find((r) => r.id === 1)?.max_score, 40);
  assert.equal(rounds.find((r) => r.id === 2)?.duration_minutes, 60);
  assert.equal(rounds.find((r) => r.id === 2)?.max_score, 100);

  // Round 1 workspace (20 randomly allocated MCQs x 2 marks), auto-save answer, and submission grading
  const ws = localStore.getRoundWorkspace(loggedIn.id, 1);
  assert.equal(ws.questions.length, 20);
  const q1 = ws.questions.find((q) => q.id === '11111111-2026-4001-8001-000000000001');
  assert.ok(q1);
  const savedAt = localStore.saveTeamAnswer(loggedIn.id, 1, q1.id, 'Change i <= n to i < n');
  assert.ok(savedAt);

  const submitRes = localStore.submitRoundAttempt(loggedIn.id, 1);
  assert.equal(submitRes.score, 2);
  assert.equal(submitRes.total_score, 2);

  // Public leaderboard exposes only public fields (no team_id, no leader_email)
  localStore.logoutTeam();
  const board = localStore.getLeaderboard();
  assert.equal(board.length, 1);
  assert.equal(board[0].rank, 1);
  assert.equal(board[0].team_name, 'Cyber Hawks');
  assert.equal(board[0].total_score, 2);
  assert.equal('team_id' in board[0], false);
  assert.equal('leader_email' in board[0], false);
});

// ---------------- 2. Real Edge Function Runtime E2E (team-register + team-login) ----------------
function createMockEdgeHarness() {
  const db = {
    authUsers: new Map(), // id -> { id, email, password }
    teams: [], // rows
    rateLimits: new Map(), // key -> { attempts, windowStartedAt, blockedUntil }
    forceInsertError: null,
    forceSignInMismatch: false,
  };

  function likeToRegex(pattern) {
    let re = '^';
    for (let i = 0; i < pattern.length; i++) {
      const ch = pattern[i];
      if (ch === '\\' && i + 1 < pattern.length) {
        re += pattern[i + 1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        i++;
      } else if (ch === '%') {
        re += '.*';
      } else if (ch === '_') {
        re += '.';
      } else {
        re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }
    }
    re += '$';
    return new RegExp(re, 'i');
  }

  function createClient() {
    return {
      auth: {
        admin: {
          async createUser({ email, password }) {
            const id = crypto.randomUUID();
            db.authUsers.set(id, { id, email, password });
            return { data: { user: { id, email } }, error: null };
          },
          async deleteUser(id) {
            db.authUsers.delete(id);
            return { data: {}, error: null };
          },
        },
        async signInWithPassword({ email, password }) {
          for (const u of db.authUsers.values()) {
            if (u.email === email && u.password === password) {
              const uid = db.forceSignInMismatch ? crypto.randomUUID() : u.id;
              return {
                data: {
                  user: { id: uid, email: u.email },
                  session: {
                    access_token: `acc_${uid}`,
                    refresh_token: `ref_${uid}`,
                    expires_in: 3600,
                    token_type: 'bearer',
                  },
                },
                error: null,
              };
            }
          }
          return { data: { user: null, session: null }, error: { message: 'Invalid credentials' } };
        },
      },
      async rpc(name, params) {
        const now = Date.now();
        if (name === 'consume_team_registration_attempt') {
          const key = params.p_ip_key;
          const row = db.rateLimits.get(key);
          if (row?.blockedUntil && row.blockedUntil > now) {
            return { data: { allowed: false }, error: null };
          }
          const expired = !row || row.windowStartedAt + params.p_window_seconds * 1000 <= now;
          const attempts = expired ? 1 : row.attempts + 1;
          const blockedUntil = attempts > params.p_max_attempts ? now + params.p_block_seconds * 1000 : null;
          db.rateLimits.set(key, {
            attempts,
            windowStartedAt: expired ? now : row.windowStartedAt,
            blockedUntil,
          });
          return { data: { allowed: !blockedUntil }, error: null };
        }
        if (name === 'consume_team_login_attempt') {
          let anyBlocked = false;
          for (const [key, max] of [
            [params.p_ip_key, params.p_max_ip_attempts],
            [params.p_team_key, params.p_max_team_attempts],
          ]) {
            const row = db.rateLimits.get(key);
            if (row?.blockedUntil && row.blockedUntil > now) {
              anyBlocked = true;
              continue;
            }
            const expired = !row || row.windowStartedAt + params.p_window_seconds * 1000 <= now;
            const attempts = expired ? 1 : row.attempts + 1;
            const blockedUntil = attempts > max ? now + params.p_block_seconds * 1000 : null;
            db.rateLimits.set(key, {
              attempts,
              windowStartedAt: expired ? now : row.windowStartedAt,
              blockedUntil,
            });
            if (blockedUntil) anyBlocked = true;
          }
          return { data: { allowed: !anyBlocked }, error: null };
        }
        if (name === 'complete_team_login_attempt') {
          db.rateLimits.delete(params.p_team_key);
          const ipRow = db.rateLimits.get(params.p_ip_key);
          if (ipRow && (!ipRow.blockedUntil || ipRow.blockedUntil <= now)) {
            ipRow.attempts = Math.max(0, ipRow.attempts - 1);
            ipRow.blockedUntil = null;
          }
          return { data: null, error: null };
        }
        return { data: null, error: { message: `Unknown RPC ${name}` } };
      },
      from(table) {
        assert.equal(table, 'teams');
        return {
          select() {
            const filters = [];
            const query = {
              ilike(col, pat) {
                filters.push({ type: 'ilike', col, regex: likeToRegex(pat) });
                return query;
              },
              eq(col, val) {
                filters.push({ type: 'eq', col, val });
                return query;
              },
              async limit(n) {
                const matches = db.teams.filter((r) =>
                  filters.every((f) =>
                    f.type === 'ilike' ? f.regex.test(String(r[f.col])) : r[f.col] === f.val
                  )
                );
                return { data: matches.slice(0, n), error: null };
              },
              async maybeSingle() {
                const match = db.teams.find((r) =>
                  filters.every((f) =>
                    f.type === 'ilike' ? f.regex.test(String(r[f.col])) : r[f.col] === f.val
                  )
                );
                return { data: match ?? null, error: null };
              },
            };
            return query;
          },
          insert(row) {
            return {
              select() {
                return {
                  async single() {
                    if (db.forceInsertError) {
                      return { data: null, error: db.forceInsertError };
                    }
                    if (db.teams.some((t) => t.team_id === row.team_id)) {
                      return {
                        data: null,
                        error: { code: '23505', message: 'duplicate key value violates unique constraint "teams_team_id_key"' },
                      };
                    }
                    if (db.teams.some((t) => t.team_name.toLowerCase() === row.team_name.toLowerCase())) {
                      return {
                        data: null,
                        error: { code: '23505', message: 'duplicate key value violates unique constraint "idx_teams_team_name_lower"' },
                      };
                    }
                    if (
                      row.leader_email &&
                      row.leader_email.trim().length > 0 &&
                      db.teams.some(
                        (t) =>
                          t.leader_email &&
                          t.leader_email.toLowerCase() === row.leader_email.toLowerCase()
                      )
                    ) {
                      return {
                        data: null,
                        error: { code: '23505', message: 'duplicate key value violates unique constraint "idx_teams_leader_email_lower"' },
                      };
                    }
                    const fullRow = {
                      id: crypto.randomUUID(),
                      ...row,
                      round1_score: 0,
                      round2_score: 0,
                      manual_adjustment: 0,
                      adjustment_note: '',
                      total_score: 0,
                      created_at: new Date().toISOString(),
                      updated_at: new Date().toISOString(),
                    };
                    db.teams.push(fullRow);
                    return { data: fullRow, error: null };
                  },
                };
              },
            };
          },
          delete() {
            return {
              async eq(col, val) {
                db.teams = db.teams.filter((t) => t[col] !== val);
                return { data: null, error: null };
              },
            };
          },
        };
      },
    };
  }

  function loadEdgeHandler(relPath) {
    let capturedHandler = null;
    globalThis.Deno = {
      env: {
        get(key) {
          const envMap = {
            SUPABASE_URL: 'https://mock.supabase.co',
            SUPABASE_ANON_KEY: 'mock-anon-key',
            SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key',
            RATE_LIMIT_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
          };
          return envMap[key];
        },
      },
      serve(handler) {
        capturedHandler = handler;
      },
    };
    const customReq = (id) => {
      if (id === 'https://esm.sh/@supabase/supabase-js@2.49.1') {
        return { createClient };
      }
      return require(id);
    };
    loadTsModule(path.join(ROOT, relPath), customReq);
    assert.ok(capturedHandler, `Expected Deno.serve handler in ${relPath}`);
    return capturedHandler;
  }

  const registerHandler = loadEdgeHandler('supabase/functions/team-register/index.ts');
  const loginHandler = loadEdgeHandler('supabase/functions/team-login/index.ts');

  return { db, registerHandler, loginHandler };
}

test('E2E Edge Functions: register -> wildcard duplicate safety -> login -> mismatch reject -> rate limit -> rollback', async () => {
  const { db, registerHandler, loginHandler } = createMockEdgeHarness();
  const info = { remoteAddr: { transport: 'tcp', hostname: '203.0.113.10', port: 12345 } };

  const makeReq = (body, ip = '203.0.113.10') =>
    new Request('https://mock.supabase.co/functions/v1/fn', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(ip ? { 'cf-connecting-ip': ip } : {}),
      },
      body: JSON.stringify(body),
    });

  // 1. Register team with underscore in name ("Bug_Hunters") and member without explicit role
  const regRes = await registerHandler(
    makeReq({
      team_name: 'Bug_Hunters',
      college_name: 'Tech University',
      leader_name: 'Alice',
      leader_email: 'alice_1@tech.edu',
      leader_phone: '+91 9876543210',
      members: [{ name: 'Bob', email: 'bob@tech.edu' }],
      password: 'Password123!',
    }),
    info
  );
  assert.equal(regRes.status, 201);
  const regJson = await regRes.json();
  assert.match(regJson.team.team_id, /^BH26-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
  assert.equal(regJson.team.members[0].role, 'Member');
  assert.equal(regJson.team.auth_email, undefined);
  assert.equal(regJson.team.user_id, undefined);
  assert.ok(regJson.session.access_token);

  // 2. Registering "BugXHunters" must SUCCEED (wildcard `_` properly escaped)
  const regWildcardRes = await registerHandler(
    makeReq({
      team_name: 'BugXHunters',
      college_name: 'Tech University',
      leader_name: 'Charlie',
      leader_email: 'aliceX1@tech.edu',
      leader_phone: '+91 9876543211',
      members: [],
      password: 'Password123!',
    }),
    info
  );
  assert.equal(regWildcardRes.status, 201);

  // 3. Duplicate team name (different casing) rejected with 409
  const dupRes = await registerHandler(
    makeReq({
      team_name: 'bug_hunters',
      college_name: 'Other',
      leader_name: 'Dave',
      leader_email: 'dave@tech.edu',
      leader_phone: '+91 9876543212',
      members: [],
      password: 'Password123!',
    }),
    info
  );
  assert.equal(dupRes.status, 409);

  // 4. Login using generated Team ID + password succeeds
  const loginRes = await loginHandler(
    makeReq({ team_id: regJson.team.team_id, password: 'Password123!' }),
    info
  );
  assert.equal(loginRes.status, 200);
  const loginJson = await loginRes.json();
  assert.equal(loginJson.team.team_id, regJson.team.team_id);
  assert.equal(loginJson.team.auth_email, undefined);
  assert.equal(loginJson.team.user_id, undefined);

  // 5. Login with mismatched user_id fails with generic 401
  db.forceSignInMismatch = true;
  const mismatchRes = await loginHandler(
    makeReq({ team_id: regJson.team.team_id, password: 'Password123!' }),
    info
  );
  assert.equal(mismatchRes.status, 401);
  assert.equal((await mismatchRes.json()).error, 'Invalid Team ID or password.');
  db.forceSignInMismatch = false;

  // 6. Rate limiting triggers 429 after 8 allowed attempts on same Team ID
  for (let i = 0; i < 7; i++) {
    const r = await loginHandler(
      makeReq({ team_id: regJson.team.team_id, password: 'WrongPassword!' }, `198.51.100.${i + 1}`),
      info
    );
    assert.equal(r.status, 401);
  }
  const blockedRes = await loginHandler(
    makeReq({ team_id: regJson.team.team_id, password: 'WrongPassword!' }, '198.51.100.99'),
    info
  );
  assert.equal(blockedRes.status, 429);

  // 7. Missing trusted IP fails closed with 503
  const noIpRes = await loginHandler(
    makeReq({ team_id: regJson.team.team_id, password: 'Password123!' }, null),
    { remoteAddr: undefined }
  );
  assert.equal(noIpRes.status, 503);

  // 8. Rollback removes Auth user if DB teams insert fails
  const authCountBefore = db.authUsers.size;
  db.forceInsertError = { code: '23514', message: 'check constraint failed' };
  const failInsertRes = await registerHandler(
    makeReq(
      {
        team_name: 'Rollback Squad',
        college_name: 'Tech University',
        leader_name: 'Eve',
        leader_email: 'eve@tech.edu',
        leader_phone: '+91 9876543299',
        members: [],
        password: 'Password123!',
      },
      '192.0.2.50'
    ),
    info
  );
  assert.equal(failInsertRes.status, 400);
  assert.equal(db.authUsers.size, authCountBefore);
});

// ---------------- 3. Admin Login, Delete Team, Leaderboard & Responsiveness ----------------
test('Admin login verification, admin delete team, public leaderboard, and responsive layout checks', () => {
  const adminPage = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'AdminDashboardPage.tsx'), 'utf8');
  const lbPage = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'PublicLeaderboardPage.tsx'), 'utf8');
  const layout = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Layout.tsx'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const vercelJson = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
  const serviceSrc = fs.readFileSync(path.join(ROOT, 'src', 'services', 'competitionService.ts'), 'utf8');

  // Admin login verifies admin_users and signs out unauthorized accounts
  assert.match(serviceSrc, /from\('admin_users'\)/);
  assert.match(serviceSrc, /if \(!admin\)[\s\S]*?await client\.auth\.signOut\(\)/);

  // Admin delete team calls server-side admin_delete_team RPC
  assert.match(serviceSrc, /rpc\('admin_delete_team',\s*\{\s*p_team_uuid:\s*teamUuid,?\s*\}\)/);
  assert.match(adminPage, /adminDeleteTeam\(deleteTarget\.id\)/);

  // Public leaderboard accessible without login & wrapped in overflow-x-auto for mobile
  assert.match(lbPage, /getPublicLeaderboard\(\)/);
  assert.match(lbPage, /overflow-x-auto/);
  assert.match(lbPage, /hidden sm:table-cell/);

  // Mobile navigation drawer & viewport meta & Vercel SPA routing
  assert.match(layout, /aria-label="Toggle Menu"/);
  assert.match(layout, /md:hidden/);
  assert.match(indexHtml, /name="viewport"\s+content="width=device-width,\s*initial-scale=1\.0"/);
  assert.match(vercelJson, /"destination":\s*"\/index\.html"/);
});

// ---------------- 4. Round Sync, Expiry Auto-Close & Manual Close Round ----------------
test('Round synchronization, 00:00 auto-close persistence, and manual Close Round enforcement', async () => {
  const memStorage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => memStorage.set(k, String(v)),
    removeItem: (k) => memStorage.delete(k),
    clear: () => memStorage.clear(),
  };

  const { localStore } = loadTsModule(path.join(ROOT, 'src', 'lib', 'localStore.ts'));
  const team = await localStore.registerTeam({
    teamName: 'Null Pointers',
    collegeName: 'Anna University',
    leaderName: 'Kiran Raj',
    leaderEmail: 'kiran@annauniv.edu',
    leaderPhone: '+91 98765 00001',
    members: [],
    password: 'StrongPassword123!',
  });

  // 1) Round 1 must be 30 min / 40 max, Round 2 must be 60 min / 100 max (140 total)
  const initialRounds = localStore.getRounds();
  assert.equal(initialRounds.find((r) => r.id === 1)?.duration_minutes, 30);
  assert.equal(initialRounds.find((r) => r.id === 1)?.max_score, 40);
  assert.equal(initialRounds.find((r) => r.id === 2)?.duration_minutes, 60);
  assert.equal(initialRounds.find((r) => r.id === 2)?.max_score, 100);

  // 2) Simulated 00:00 expiry (20 seconds ago) auto-closes Round 1 and stays closed on reload
  const rawState = JSON.parse(globalThis.localStorage.getItem('bughunt2026_local_state_v1'));
  const expiredAt = new Date(Date.now() - 20_000).toISOString();
  rawState.rounds = rawState.rounds.map((r) =>
    r.id === 1
      ? {
          ...r,
          status: 'active',
          starts_at: new Date(Date.now() - 30 * 60_000 - 20_000).toISOString(),
          ends_at: expiredAt,
          closed_at: null,
          close_reason: null,
        }
      : r
  );
  globalThis.localStorage.setItem('bughunt2026_local_state_v1', JSON.stringify(rawState));

  const synced = localStore.syncExpiredRounds();
  assert.equal(synced, true);
  const reloadedRounds = localStore.getRounds();
  const r1Expired = reloadedRounds.find((r) => r.id === 1);
  assert.equal(r1Expired?.status, 'completed');
  assert.equal(r1Expired?.close_reason, 'expired');

  const closedWs = localStore.getRoundWorkspace(team.id, 1);
  assert.equal(closedWs.round.status, 'completed');
  assert.equal(closedWs.questions.length, 0);

  assert.throws(
    () => localStore.saveTeamAnswer(team.id, 1, 'q-r1-1', 'Option A'),
    /closed/i
  );
  assert.throws(
    () => localStore.submitRoundAttempt(team.id, 1),
    /ended and submissions are closed/i
  );

  // 3) Manual Close Round immediately blocks saving and submissions even with future ends_at
  const manualState = JSON.parse(globalThis.localStorage.getItem('bughunt2026_local_state_v1'));
  manualState.rounds = manualState.rounds.map((r) =>
    r.id === 2
      ? {
          ...r,
          status: 'completed',
          starts_at: new Date().toISOString(),
          ends_at: new Date(Date.now() + 60 * 60_000).toISOString(),
          closed_at: new Date().toISOString(),
          close_reason: 'manual',
        }
      : r
  );
  globalThis.localStorage.setItem('bughunt2026_local_state_v1', JSON.stringify(manualState));

  assert.throws(
    () => localStore.saveTeamAnswer(team.id, 2, 'q-r2-1', 'Sign with HS256'),
    /closed/i
  );
  assert.throws(
    () => localStore.submitRoundAttempt(team.id, 2),
    /closed by the administrator/i
  );

  // 4) Realtime publication & sync wiring checks across migration and UI
  const migration006 = fs.readFileSync(
    path.join(ROOT, 'supabase', 'migrations', '006_round_sync_and_auto_close.sql'),
    'utf8'
  );
  const teamDash = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'TeamDashboardPage.tsx'), 'utf8');
  const adminDash = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'AdminDashboardPage.tsx'), 'utf8');
  const arena = fs.readFileSync(path.join(ROOT, 'src', 'components', 'RoundArena.tsx'), 'utf8');

  assert.match(migration006, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.rounds/);
  assert.match(migration006, /CREATE OR REPLACE FUNCTION public\.sync_expired_rounds\(\)/);
  assert.match(teamDash, /team-dashboard-/);
  assert.match(adminDash, /admin-rounds-sync/);
  assert.match(arena, /arena-\$\{teamUuid\}-\$\{roundId\}/);
});

// ---------------- 5. 140-Mark Architecture, 30 Questions & Round 2 Normalization ----------------
test('30-question bank quotas, Round 2 multiline normalization, and 140-mark idempotent SQL migration', async () => {
  const memStorage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => memStorage.set(k, String(v)),
    removeItem: (k) => memStorage.delete(k),
    clear: () => memStorage.clear(),
  };

  const { normalizeOutputAnswer } = loadTsModule(path.join(ROOT, 'src', 'lib', 'answerNormalization.ts'));
  const { localStore } = loadTsModule(path.join(ROOT, 'src', 'lib', 'localStore.ts'));

  // Normalization: Windows/Mac/Linux CRLF->LF + trailing whitespace stripped; internal spaces, indent & case preserved
  assert.equal(
    normalizeOutputAnswer('O:1  \r\nE:4\t \r\nO:3\rE:8\r\n\r\n'),
    'O:1\nE:4\nO:3\nE:8'
  );
  assert.equal(
    normalizeOutputAnswer('  alpha   beta  \n  Gamma\t\n\n'),
    '  alpha   beta\n  Gamma'
  );
  assert.notEqual(normalizeOutputAnswer('Start\nend'), normalizeOutputAnswer('Start\nEnd'));

  // Activate Round 2 and verify quotas & multiline grading
  const team = await localStore.registerTeam({
    teamName: 'Output Masters',
    collegeName: 'PSG Tech',
    leaderName: 'Divya S',
    leaderEmail: 'divya@psg.edu',
    leaderPhone: '+91 98765 11111',
    members: [],
    password: 'StrongPassword123!',
  });

  const raw = JSON.parse(globalThis.localStorage.getItem('bughunt2026_local_state_v1'));
  const r1Qs = raw.questions.filter((q) => q.round_id === 1);
  const r2Qs = raw.questions.filter((q) => q.round_id === 2);

  // Verify exact Round 1 quotas: 20 MCQs x 2 = 40 marks (8 easy, 8 medium, 4 hard, 4 options each)
  assert.equal(r1Qs.length, 20);
  assert.equal(r1Qs.filter((q) => q.difficulty === 'easy').length, 8);
  assert.equal(r1Qs.filter((q) => q.difficulty === 'medium').length, 8);
  assert.equal(r1Qs.filter((q) => q.difficulty === 'hard').length, 4);
  assert.equal(r1Qs.reduce((sum, q) => sum + q.points, 0), 40);
  for (const q of r1Qs) {
    assert.equal(q.question_type, 'mcq');
    assert.equal(q.points, 2);
    assert.equal(q.options.length, 4);
    assert.equal(q.options.filter((opt) => opt === q.correct_answer).length, 1);
  }

  // Verify exact Round 2 quotas: 20 multiline output prediction x 5 = 100 marks (6 easy, 8 medium, 6 hard)
  assert.equal(r2Qs.length, 20);
  assert.equal(r2Qs.filter((q) => q.difficulty === 'easy').length, 6);
  assert.equal(r2Qs.filter((q) => q.difficulty === 'medium').length, 8);
  assert.equal(r2Qs.filter((q) => q.difficulty === 'hard').length, 6);
  assert.equal(r2Qs.reduce((sum, q) => sum + q.points, 0), 100);
  for (const q of r2Qs) {
    assert.equal(q.question_type, 'text');
    assert.equal(q.case_sensitive, true);
    assert.equal(q.points, 5);
  }

  // Open Round 2 without eliminating Round 1 team
  raw.rounds = raw.rounds.map((r) =>
    r.id === 2
      ? {
          ...r,
          status: 'active',
          starts_at: new Date().toISOString(),
          ends_at: new Date(Date.now() + 60 * 60_000).toISOString(),
        }
      : r
  );
  globalThis.localStorage.setItem('bughunt2026_local_state_v1', JSON.stringify(raw));

  const r2Ws = localStore.getRoundWorkspace(team.id, 2);
  assert.equal(r2Ws.questions.length, 20);

  // Q1 with CRLF and trailing spaces/newlines -> graded 5 marks; Q2 wrong capitalization -> 0 marks; Q3 exact -> 5 marks
  localStore.saveTeamAnswer(team.id, 2, r2Qs[0].id, 'O:1  \r\nE:4\t\r\nO:3 \r\nE:8\r\n\r\n');
  localStore.saveTeamAnswer(team.id, 2, r2Qs[1].id, 'BETA-GAMMA\n4\ngamma | beta');
  localStore.saveTeamAnswer(team.id, 2, r2Qs[2].id, 'a=14\nb=5  \n');

  const r2Res = localStore.submitRoundAttempt(team.id, 2);
  assert.equal(r2Res.score, 10);
  assert.equal(r2Res.total_score, 10);

  // Migration 007 + 009 static verification: 140 cap, normalization, 40 deterministic UUIDs, non-destructive & idempotent
  const migration007 = fs.readFileSync(
    path.join(ROOT, 'supabase', 'migrations', '007_bug_spotter_and_output_master.sql'),
    'utf8'
  );
  const migration009 = fs.readFileSync(
    path.join(ROOT, 'supabase', 'migrations', '009_round2_20_questions_60min.sql'),
    'utf8'
  );
  assert.match(migration007, /LEAST\(140/);
  assert.match(migration007, /_normalize_output_answer/);
  assert.match(migration009, /duration_minutes = 60/);
  assert.match(migration009, /ON CONFLICT \(id\) DO UPDATE/);
  assert.doesNotMatch(migration009, /DELETE FROM public\.(teams|questions|round_submissions|team_answers)/i);
  const r1Uuids = migration007.match(/11111111-2026-4001-8001-0000000000\d{2}/g) ?? [];
  const r2Uuids = migration009.match(/22222222-2026-4002-8002-0000000000\d{2}/g) ?? [];
  assert.equal(new Set(r1Uuids).size, 20);
  assert.equal(new Set(r2Uuids).size, 20);

  // Multiline textarea verified in RoundArena and AdminDashboardPage; correct_answer never fetched in RoundArena
  const arenaSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'RoundArena.tsx'), 'utf8');
  const adminSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'AdminDashboardPage.tsx'), 'utf8');
  assert.match(arenaSrc, /<textarea[\s\S]*answers\[currentQ\.id\]/);
  assert.match(adminSrc, /questionDraft\.question_type === 'text'[\s\S]*?<textarea/);
  assert.doesNotMatch(arenaSrc, /correct_answer/);
});

// ---------------- 6. Multi-Session Realtime Sync, Pause/Resume, Violations & Revocation ----------------
test('Multi-session (1 Admin + 2 Participants): live round lifecycle, pause/resume, announcements, tab violations, overrides, disable/delete', async () => {
  const memStorage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => memStorage.set(k, String(v)),
    removeItem: (k) => memStorage.delete(k),
    clear: () => memStorage.clear(),
  };

  const { localStore } = loadTsModule(path.join(ROOT, 'src', 'lib', 'localStore.ts'));
  const { getParticipantRoundStatus } = loadTsModule(path.join(ROOT, 'src', 'lib', 'roundStatus.ts'));

  // Two distinct registered participants
  const p1 = await localStore.registerTeam({
    teamName: 'Alpha Exploit',
    collegeName: 'IIT Madras',
    leaderName: 'Arjun V',
    leaderEmail: 'arjun@iitm.ac.in',
    leaderPhone: '+91 98765 22221',
    members: [],
    password: 'StrongPassword123!',
  });

  const p2 = await localStore.registerTeam({
    teamName: 'Beta Binary',
    collegeName: 'NIT Trichy',
    leaderName: 'Meera K',
    leaderEmail: 'meera@nitt.edu',
    leaderPhone: '+91 98765 22222',
    members: [],
    password: 'StrongPassword123!',
  });

  // Start clean Round 1 via Admin
  const startedR1 = localStore.adminStartRound(1, 30);
  assert.equal(startedR1.status, 'active');
  assert.ok(startedR1.starts_at);
  assert.equal(startedR1.ends_at, null);
  assert.equal(getParticipantRoundStatus(startedR1, null), 'Round Open');

  // Both participants receive identical round state & enter Round 1 (personal timers start on Start Round)
  const p1WsInit = localStore.getRoundWorkspace(p1.id, 1);
  const p2WsInit = localStore.getRoundWorkspace(p2.id, 1);
  assert.equal(p1WsInit.round.status, 'active');
  assert.equal(p2WsInit.round.status, 'active');
  assert.ok(p1WsInit.submission?.attempt_ends_at);
  assert.ok(p2WsInit.submission?.attempt_ends_at);
  assert.equal(getParticipantRoundStatus(p1WsInit.round, p1WsInit.submission), 'Round Running');
  assert.equal(getParticipantRoundStatus(p2WsInit.round, p2WsInit.submission), 'Round Running');

  // P1 & P2 answer allocated Round 1 questions
  const p1Q1 = p1WsInit.questions.find((q) => q.id === '11111111-2026-4001-8001-000000000001');
  const p1Q2 = p1WsInit.questions.find((q) => q.id === '11111111-2026-4001-8001-000000000002');
  const p2Q1 = p2WsInit.questions.find((q) => q.id === '11111111-2026-4001-8001-000000000001');
  assert.ok(p1Q1 && p1Q2 && p2Q1);

  localStore.saveTeamAnswer(p1.id, 1, p1Q1.id, 'Change i <= n to i < n');
  localStore.saveTeamAnswer(
    p1.id,
    1,
    p1Q2.id,
    'Line 2 uses assignment (=) instead of equality comparison (==)'
  );
  localStore.saveTeamAnswer(p2.id, 1, p2Q1.id, 'Change i <= n to i < n');

  // Admin Pauses Round 1 -> both participants transition to Round Paused with preserved remaining_seconds & writes blocked
  const pausedR1 = localStore.adminPauseRound(1);
  assert.equal(pausedR1.status, 'paused');
  assert.ok((pausedR1.remaining_seconds ?? 0) > 1700 && (pausedR1.remaining_seconds ?? 0) <= 1800);
  assert.equal(pausedR1.ends_at, null);
  assert.equal(getParticipantRoundStatus(pausedR1, localStore.getTeamSubmissions(p1.id)[0]), 'Round Paused');
  assert.equal(getParticipantRoundStatus(pausedR1, localStore.getTeamSubmissions(p2.id)[0]), 'Round Paused');
  assert.throws(
    () => localStore.saveTeamAnswer(p1.id, 1, p1WsInit.questions[2].id, 'nope'),
    /paused/i
  );

  // Admin Resumes Round 1 -> timer resumes cleanly for all participants using remaining_seconds
  const resumedR1 = localStore.adminResumeRound(1);
  assert.equal(resumedR1.status, 'active');
  assert.ok(localStore.getTeamSubmissions(p1.id)[0].attempt_ends_at);
  assert.equal(getParticipantRoundStatus(resumedR1, localStore.getTeamSubmissions(p1.id)[0]), 'Round Running');

  // Tab Switching Violations on Participant 1:
  // Violation #1: Warning only (0 penalty, unlocked)
  const v1 = localStore.recordTabViolation(p1.id, 1, 'Browser tab switched');
  assert.equal(v1.recorded, true);
  assert.equal(v1.violation_count, 1);
  assert.equal(v1.penalty_applied, 0);
  assert.equal(v1.is_locked, false);

  // Admin End Round 1 -> auto-submits, grades, and locks attempts for both P1 (4) and P2 (2)
  const endR1 = localStore.adminEndRound(1);
  assert.equal(endR1.round.status, 'completed');
  assert.equal(endR1.round.close_reason, 'ended');
  assert.equal(endR1.auto_submitted, 2);

  const p1SubsAfterEnd = localStore.getTeamSubmissions(p1.id);
  const p2SubsAfterEnd = localStore.getTeamSubmissions(p2.id);
  assert.equal(p1SubsAfterEnd[0].score, 4);
  assert.equal(p2SubsAfterEnd[0].score, 2);
  assert.equal(getParticipantRoundStatus(endR1.round, p1SubsAfterEnd[0]), 'Attempt Locked');
  assert.equal(getParticipantRoundStatus(endR1.round, p2SubsAfterEnd[0]), 'Attempt Locked');

  // Admin starts Round 2 -> all teams qualify (no elimination)
  const startedR2 = localStore.adminStartRound(2, 60);
  assert.equal(startedR2.status, 'active');
  assert.equal(getParticipantRoundStatus(startedR2, null), 'Round Open');

  const p1R2Ws = localStore.getRoundWorkspace(p1.id, 2);
  const p1R2Q1 = p1R2Ws.questions.find((q) => q.id === '22222222-2026-4002-8002-000000000001');
  assert.ok(p1R2Q1);
  localStore.saveTeamAnswer(p1.id, 2, p1R2Q1.id, 'O:1\nE:4\nO:3\nE:8');

  // P1 Tab Violation #1 (warning), Violation #2 (-5 marks penalty reflected on score & leaderboard), Violation #3 (Attempt Locked!)
  const r2v1 = localStore.recordTabViolation(p1.id, 2);
  assert.equal(r2v1.violation_count, 1);
  assert.equal(r2v1.penalty_applied, 0);
  assert.equal(r2v1.is_locked, false);

  const r2v2 = localStore.recordTabViolation(p1.id, 2);
  assert.equal(r2v2.violation_count, 2);
  assert.equal(r2v2.penalty_applied, 5);
  assert.equal(r2v2.is_locked, false);
  // P1 had R1 score = 4; after -5 penalty total_score floors at 0 immediately
  assert.equal(r2v2.total_score, 0);

  const r2v3 = localStore.recordTabViolation(p1.id, 2);
  assert.equal(r2v3.violation_count, 3);
  assert.equal(r2v3.is_locked, true);
  // Round 2 answer (5) + R1 (4) - penalty (5) = 4
  assert.equal(r2v3.total_score, 4);

  // Admin Override unlocks P1 Round 2 and waives -5 penalty -> status returns to Round Running & score restored!
  const overrideRes = localStore.adminOverrideViolation(p1.id, 2, 0, true, true, 'Verified false trigger');
  assert.equal(overrideRes.submission.is_locked, false);
  assert.equal(overrideRes.submission.violation_count, 0);
  assert.equal(overrideRes.submission.penalty_applied, 0);
  assert.equal(overrideRes.submission.status, 'in_progress');
  assert.equal(overrideRes.team.total_score, 9);
  assert.equal(getParticipantRoundStatus(startedR2, overrideRes.submission), 'Round Running');

  // Live announcement pushed without refresh
  const ann = localStore.adminCreateAnnouncement('Live Test', 'Round 2 closing soon', 'urgent', true);
  assert.ok(localStore.getAnnouncements().some((a) => a.id === ann.id));

  // Admin Close Round 2 -> shows Round Closed and rejects answering/submission
  const closedR2 = localStore.adminCloseRound(2);
  assert.equal(closedR2.status, 'completed');
  assert.equal(closedR2.close_reason, 'manual');
  assert.equal(getParticipantRoundStatus(closedR2, overrideRes.submission), 'Round Closed');
  assert.throws(
    () => localStore.saveTeamAnswer(p1.id, 2, p1R2Ws.questions[0].id, 'late edit'),
    /closed/i
  );

  // Disable Team 2 -> access revoked immediately and hidden from public leaderboard
  const disabledP2 = localStore.adminSetTeamDisabled(p2.id, true, 'Policy check');
  assert.equal(disabledP2.is_disabled, true);
  assert.equal(localStore.getLeaderboard().some((e) => e.team_name === 'Beta Binary'), false);
  await assert.rejects(() => localStore.loginTeam(p2.team_id, 'StrongPassword123!'), /disabled/i);
  assert.throws(() => localStore.getRoundWorkspace(p2.id, 2), /disabled/i);

  // Delete Team 2 -> team profile gone (revoked) while P1 preserved
  localStore.adminDeleteTeam(p2.id);
  const lb = localStore.getLeaderboard();
  assert.equal(lb.length, 1);
  assert.equal(lb[0].team_name, 'Alpha Exploit');

  // Static audit of Realtime hook, Migration 008, UI status compliance, and zero window.location.reload
  const rtHook = fs.readFileSync(path.join(ROOT, 'src', 'hooks', 'useRealtimeSync.ts'), 'utf8');
  const mig008 = fs.readFileSync(
    path.join(ROOT, 'supabase', 'migrations', '008_realtime_sync_pause_violations.sql'),
    'utf8'
  );
  const teamDash = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'TeamDashboardPage.tsx'), 'utf8');
  const lbPage = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'PublicLeaderboardPage.tsx'), 'utf8');
  const authCtx = fs.readFileSync(path.join(ROOT, 'src', 'contexts', 'AuthContext.tsx'), 'utf8');

  assert.doesNotMatch(rtHook + teamDash + lbPage + authCtx, /window\.location\.reload/);
  assert.match(rtHook, /addEventListener\('online'/);
  assert.match(rtHook, /removeChannel/);
  assert.match(rtHook, /BroadcastChannel/);
  assert.match(mig008, /'rounds'/);
  assert.match(mig008, /'announcements'/);
  assert.match(mig008, /'teams'/);
  assert.match(mig008, /'round_submissions'/);
  assert.match(mig008, /'tab_violations'/);
  assert.match(mig008, /'leaderboard_signals'/);
  assert.match(lbPage, /leaderboard_signals/);
  assert.match(authCtx, /is_disabled/);
});

// ---------------- 7. Randomized Question Allocation, MCQ Shuffle, Re-Login Persistence & Admin Review ----------------
test('Per-team random question allocation, MCQ option shuffle, re-login persistence, expiry auto-submit, and Admin review', async () => {
  const memStorage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => memStorage.set(k, String(v)),
    removeItem: (k) => memStorage.delete(k),
    clear: () => memStorage.clear(),
  };

  const { localStore } = loadTsModule(path.join(ROOT, 'src', 'lib', 'localStore.ts'));

  const teamA = await localStore.registerTeam({
    teamName: 'Random Squad A',
    collegeName: 'CIT',
    leaderName: 'Ravi',
    leaderEmail: 'ravi@cit.edu',
    leaderPhone: '+91 98765 33331',
    members: [],
    password: 'StrongPassword123!',
  });

  const teamB = await localStore.registerTeam({
    teamName: 'Random Squad B',
    collegeName: 'PSG',
    leaderName: 'Ananya',
    leaderEmail: 'ananya@psg.edu',
    leaderPhone: '+91 98765 33332',
    members: [],
    password: 'StrongPassword123!',
  });

  localStore.adminStartRound(1, 30);
  localStore.adminStartRound(2, 60);

  // Allocate Round 1 & Round 2 for both teams independently
  const wsA1 = localStore.getRoundWorkspace(teamA.id, 1);
  const wsB1 = localStore.getRoundWorkspace(teamB.id, 1);
  assert.equal(wsA1.questions.length, 20);
  assert.equal(wsB1.questions.length, 20);

  // Unique questions per team (no duplicates)
  assert.equal(new Set(wsA1.questions.map((q) => q.id)).size, 20);
  assert.equal(new Set(wsB1.questions.map((q) => q.id)).size, 20);

  // Difficulty quotas preserved for Round 1 (8 easy, 8 medium, 4 hard)
  assert.equal(wsA1.questions.filter((q) => q.difficulty === 'easy').length, 8);
  assert.equal(wsA1.questions.filter((q) => q.difficulty === 'medium').length, 8);
  assert.equal(wsA1.questions.filter((q) => q.difficulty === 'hard').length, 4);

  // Order across Team A and Team B is independently shuffled
  assert.notDeepEqual(
    wsA1.questions.map((q) => q.id),
    wsB1.questions.map((q) => q.id)
  );

  // Round 2 random allocation (6 easy, 8 medium, 6 hard) & independent order
  const wsA2 = localStore.getRoundWorkspace(teamA.id, 2);
  const wsB2 = localStore.getRoundWorkspace(teamB.id, 2);
  assert.equal(wsA2.questions.length, 20);
  assert.equal(wsB2.questions.length, 20);
  assert.equal(new Set(wsA2.questions.map((q) => q.id)).size, 20);
  assert.equal(wsA2.questions.filter((q) => q.difficulty === 'easy').length, 6);
  assert.equal(wsA2.questions.filter((q) => q.difficulty === 'medium').length, 8);
  assert.equal(wsA2.questions.filter((q) => q.difficulty === 'hard').length, 6);
  assert.notDeepEqual(
    wsA2.questions.map((q) => q.id),
    wsB2.questions.map((q) => q.id)
  );

  // Save answer, log out, re-login, and verify same order, options, answers, and timer deadline persist
  const pickedA2 = wsA2.questions.find((q) => q.id === '22222222-2026-4002-8002-000000000011');
  assert.ok(pickedA2);
  localStore.saveTeamAnswer(teamA.id, 2, pickedA2.id, 'CYBER\nsecurity\n13');
  const originalDeadline = wsA2.submission?.attempt_ends_at;

  localStore.logoutTeam();
  const reLogged = await localStore.loginTeam(teamA.team_id, 'StrongPassword123!');
  const wsA1Reload = localStore.getRoundWorkspace(reLogged.id, 1);
  const wsA2Reload = localStore.getRoundWorkspace(reLogged.id, 2);

  assert.deepEqual(
    wsA1Reload.questions.map((q) => q.id),
    wsA1.questions.map((q) => q.id)
  );
  assert.deepEqual(
    wsA1Reload.questions.map((q) => q.options),
    wsA1.questions.map((q) => q.options)
  );
  assert.deepEqual(
    wsA2Reload.questions.map((q) => q.id),
    wsA2.questions.map((q) => q.id)
  );
  assert.equal(wsA2Reload.answers[pickedA2.id], 'CYBER\nsecurity\n13');
  assert.equal(wsA2Reload.submission?.attempt_ends_at, originalDeadline);

  // Simulate Team A Round 2 personal timer expiry -> server syncExpiredRounds auto-submits & grades 5 marks!
  const storedState = JSON.parse(globalThis.localStorage.getItem('bughunt2026_local_state_v1'));
  storedState.submissions = storedState.submissions.map((s) =>
    s.team_uuid === teamA.id && s.round_id === 2
      ? { ...s, attempt_ends_at: new Date(Date.now() - 5000).toISOString() }
      : s
  );
  globalThis.localStorage.setItem('bughunt2026_local_state_v1', JSON.stringify(storedState));
  assert.equal(localStore.syncExpiredRounds(), true);

  // Admin review returns allocated order + correctness + expected key without touching Team B
  const reviewA2 = localStore.adminGetTeamAttemptReview(teamA.id, 2);
  assert.equal(reviewA2.allocated_count, 20);
  assert.equal(reviewA2.submission?.status, 'submitted');
  assert.equal(reviewA2.submission?.score, 5);
  const reviewedItem = reviewA2.items.find((item) => item.question_id === pickedA2.id);
  assert.equal(reviewedItem?.is_correct, true);
  assert.equal(reviewedItem?.points_awarded, 5);

  // Verify Team B is still in_progress (independent timer & allocation!)
  const subB2 = localStore.getTeamSubmissions(teamB.id).find((s) => s.round_id === 2);
  assert.equal(subB2?.status, 'in_progress');

  // Verify HH:MM:SS timer, syntax highlighter CodeViewer, RoundArena counters, Admin UI & Migration 010
  const timerSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'CountdownTimer.tsx'), 'utf8');
  const codeViewerSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'CodeViewer.tsx'), 'utf8');
  const arenaSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'RoundArena.tsx'), 'utf8');
  const adminSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'AdminDashboardPage.tsx'), 'utf8');
  const teamSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'TeamDashboardPage.tsx'), 'utf8');
  const mig010 = fs.readFileSync(
    path.join(ROOT, 'supabase', 'migrations', '010_random_allocation_team_timer.sql'),
    'utf8'
  );

  assert.match(timerSrc, /\$\{String\(hours\)\.padStart\(2, '0'\)\}:\$\{String\(mins\)\.padStart\(2, '0'\)\}:\$\{String\(secs\)\.padStart\(2, '0'\)\}/);
  assert.match(codeViewerSrc, /code\.split\(\/\\r\\n\|\\r\|\\n\/\)/);
  assert.match(arenaSrc, /<CodeViewer/);
  assert.match(arenaSrc, /Unanswered/);
  assert.match(adminSrc, /adminGetTeamAttemptReview/);
  assert.match(adminSrc, /Insufficient questions in bank/i);
  assert.match(teamSrc, /Start Round/);
  assert.match(mig010, /CREATE TABLE IF NOT EXISTS public\.team_round_allocations/);
  assert.match(mig010, /_allocate_team_round_questions/);
  assert.match(mig010, /_shuffle_jsonb_array/);
  assert.match(mig010, /admin_get_team_attempt_review/);
  assert.doesNotMatch(mig010, /DELETE FROM public\.(teams|rounds|questions|round_submissions|team_answers)/i);
});

test('8. Debug Sprint rename, rules & scoring copy updates, and minimal registration (team/college/password only)', async () => {
  const { registerHandler, loginHandler } = createMockEdgeHarness();
  const makeReq = (body) =>
    new Request('https://example.supabase.co/functions/v1/team-register', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cf-connecting-ip': '203.0.113.44',
      },
      body: JSON.stringify(body),
    });

  // Multiple teams register with ONLY team_name, college_name, and password (no name/email/phone)
  const res1 = await registerHandler(
    makeReq({
      team_name: 'Minimal Team Alpha',
      college_name: 'Cyber Inst',
      password: 'Password123!',
    }),
    { remoteAddr: { transport: 'tcp', hostname: '203.0.113.44', port: 1234 } }
  );
  assert.equal(res1.status, 201);
  const json1 = await res1.json();
  assert.match(json1.team.team_id, /^BH26-/);
  assert.equal(json1.team.leader_name, '');
  assert.equal(json1.team.leader_email, '');
  assert.equal(json1.team.leader_phone, '');

  const res2 = await registerHandler(
    makeReq({
      team_name: 'Minimal Team Beta',
      college_name: 'Cyber Inst',
      password: 'Password123!',
    }),
    { remoteAddr: { transport: 'tcp', hostname: '203.0.113.44', port: 1234 } }
  );
  assert.equal(res2.status, 201);
  const json2 = await res2.json();
  assert.notEqual(json2.team.team_id, json1.team.team_id);

  // Team registered without name/email/phone can log in immediately
  const loginRes = await loginHandler(
    new Request('https://example.supabase.co/functions/v1/team-login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cf-connecting-ip': '203.0.113.45',
      },
      body: JSON.stringify({
        team_id: json2.team.team_id,
        password: 'Password123!',
      }),
    }),
    { remoteAddr: { transport: 'tcp', hostname: '203.0.113.45', port: 1234 } }
  );
  assert.equal(loginRes.status, 200);

  const homeSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'HomePage.tsx'), 'utf8');
  const regSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'RegisterPage.tsx'), 'utf8');
  const lbSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'PublicLeaderboardPage.tsx'), 'utf8');
  const localSrc = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'localStore.ts'), 'utf8');
  const mig011 = fs.readFileSync(
    path.join(ROOT, 'supabase', 'migrations', '011_round2_debug_sprint.sql'),
    'utf8'
  );
  const mig012 = fs.readFileSync(
    path.join(ROOT, 'supabase', 'migrations', '012_optional_leader_contact.sql'),
    'utf8'
  );

  assert.match(homeSrc, /ROUND 2 – DEBUG SPRINT/);
  assert.match(homeSrc, /Debug Sprint/);
  assert.match(homeSrc, /5 teams are eliminated after Round 2/i);
  assert.doesNotMatch(homeSrc, /Output Master/i);
  assert.doesNotMatch(homeSrc, /Team Composition/i);
  assert.doesNotMatch(homeSrc, /Server-Side/i);
  assert.doesNotMatch(homeSrc, /<p[^>]*>\s*Scoring\s*<\/p>/i);
  assert.doesNotMatch(homeSrc, /No Elimination/i);

  assert.match(regSrc, /Team Name/);
  assert.match(regSrc, /College \/ Institution/);
  assert.match(regSrc, /Create Password/);
  assert.match(regSrc, /Confirm Password/);
  assert.doesNotMatch(regSrc, /Leader Full Name/);
  assert.doesNotMatch(regSrc, /Leader Email/);
  assert.doesNotMatch(regSrc, /Leader Phone/);
  assert.doesNotMatch(regSrc, /Member 2/);
  assert.doesNotMatch(regSrc, /Add Member/);

  assert.match(lbSrc, /5 teams are eliminated after Round 2/i);
  assert.match(localSrc, /ROUND 2 – DEBUG SPRINT/);
  assert.match(mig011, /ROUND 2 – DEBUG SPRINT/);
  assert.match(mig012, /idx_teams_leader_email_lower/);

  const { formatParticipantRoundBadge } = loadTsModule(path.join(ROOT, 'src', 'lib', 'roundStatus.ts'));
  assert.equal(formatParticipantRoundBadge('Round Open'), 'Active');
  assert.equal(formatParticipantRoundBadge('Round Running'), 'Active');
  assert.equal(formatParticipantRoundBadge('Round Paused'), 'Paused');
  assert.equal(formatParticipantRoundBadge('Waiting for Admin'), 'Upcoming');
  assert.equal(formatParticipantRoundBadge('Round Closed'), 'Completed');
  assert.equal(formatParticipantRoundBadge('Attempt Submitted'), 'Completed');
  assert.equal(formatParticipantRoundBadge('Attempt Locked'), 'Attempt Locked');

  const adminPageSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'AdminDashboardPage.tsx'), 'utf8');
  const adminLoginSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'AdminLoginPage.tsx'), 'utf8');
  const supabaseLibSrc = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'supabase.ts'), 'utf8');
  const realtimeHookSrc = fs.readFileSync(path.join(ROOT, 'src', 'hooks', 'useRealtimeSync.ts'), 'utf8');
  assert.match(adminPageSrc, /realtimeClient:\s*adminSupabase/);
  assert.match(adminPageSrc, /Promise\.allSettled/);
  assert.match(adminPageSrc, /adminSetRoundStatus/);
  assert.match(realtimeHookSrc, /visibilitychange/);
  assert.doesNotMatch(adminLoginSrc, /if\s*\(admin\)\s*\{\s*return\s*<Navigate\s+to="\/admin"/);
  assert.match(supabaseLibSrc, /window\.sessionStorage/);
  assert.doesNotMatch(adminPageSrc, /<th[^>]*>\s*Leader\s*<\/th>/);
  assert.doesNotMatch(adminPageSrc, /<th[^>]*>\s*Members\s*<\/th>/);

  const authCtxSrc = fs.readFileSync(path.join(ROOT, 'src', 'contexts', 'AuthContext.tsx'), 'utf8');
  const serviceSrc = fs.readFileSync(path.join(ROOT, 'src', 'services', 'competitionService.ts'), 'utf8');
  assert.match(authCtxSrc, /Promise\.allSettled/);
  assert.match(serviceSrc, /signOut\(\{\s*scope:\s*'local'\s*\}\)/);
});
