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
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', transpiled.outputText);
  fn(mod.exports, customRequire ?? require, mod, filePath, path.dirname(filePath));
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

  // Round 1 workspace, auto-save answer, and submission grading
  const ws = localStore.getRoundWorkspace(loggedIn.id, 1);
  assert.ok(ws.questions.length >= 1);
  const q1 = ws.questions[0];
  const savedAt = localStore.saveTeamAnswer(loggedIn.id, 1, q1.id, 'Line 3: i <= len');
  assert.ok(savedAt);

  const submitRes = localStore.submitRoundAttempt(loggedIn.id, 1);
  assert.equal(submitRes.score, 10);
  assert.equal(submitRes.total_score, 10);

  // Public leaderboard exposes only public fields (no team_id, no leader_email)
  localStore.logoutTeam();
  const board = localStore.getLeaderboard();
  assert.equal(board.length, 1);
  assert.equal(board[0].rank, 1);
  assert.equal(board[0].team_name, 'Cyber Hawks');
  assert.equal(board[0].total_score, 10);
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
                    if (db.teams.some((t) => t.leader_email.toLowerCase() === row.leader_email.toLowerCase())) {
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
