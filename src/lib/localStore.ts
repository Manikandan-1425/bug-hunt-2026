import type {
  Announcement,
  LeaderboardEntry,
  QuestionAdmin,
  QuestionPublic,
  RegistrationPayload,
  Round,
  RoundSubmission,
  RoundWorkspace,
  SubmitRoundResult,
  Team,
} from '../types/competition';

const STORAGE_KEY = 'bughunt2026_local_state_v1';
const SESSION_KEY = 'bughunt2026_local_team_session_v1';

interface LocalTeamRecord extends Team {
  password_hash: string;
}

interface LocalAnswerRecord {
  team_uuid: string;
  round_id: 1 | 2;
  question_id: string;
  answer_text: string;
  saved_at: string;
}

interface LocalState {
  teams: LocalTeamRecord[];
  rounds: Round[];
  questions: QuestionAdmin[];
  submissions: RoundSubmission[];
  answers: LocalAnswerRecord[];
  announcements: Announcement[];
}

const DEFAULT_ROUNDS: Round[] = [
  {
    id: 1,
    title: 'Round 1: Recon & Triage',
    subtitle: 'Syntax Diagnostics, Logic Bugs & Output Forensics',
    description:
      'Identify broken control flows, off-by-one anomalies, race conditions, and insecure defaults across polyglot snippets.',
    status: 'active',
    duration_minutes: 45,
    max_score: 60,
    starts_at: new Date().toISOString(),
    ends_at: new Date(Date.now() + 45 * 60 * 1000).toISOString(),
  },
  {
    id: 2,
    title: 'Round 2: Deep Exploit & Patch',
    subtitle: 'Vulnerability Hunting, Security Audits & Root-Cause Fixes',
    description:
      'Hunt critical security flaws, injection vectors, auth bypasses, and memory/async bugs under strict time pressure.',
    status: 'upcoming',
    duration_minutes: 60,
    max_score: 90,
    starts_at: null,
    ends_at: null,
  },
];

const DEFAULT_QUESTIONS: QuestionAdmin[] = [
  {
    id: 'q-r1-1',
    round_id: 1,
    order_index: 1,
    title: 'Off-by-One Buffer Bounds',
    category: 'Code Debugging',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'Which line introduces an out-of-bounds memory read in this C utility function?',
    code_snippet:
      '1: int sum_array(const int *arr, size_t len) {\n2:   int total = 0;\n3:   for (size_t i = 0; i <= len; i++) {\n4:     total += arr[i];\n5:   }\n6:   return total;\n7: }',
    language: 'c',
    options: [
      'Line 2: total = 0',
      'Line 3: i <= len',
      'Line 4: total += arr[i]',
      'Line 6: return total',
    ],
    correct_answer: 'Line 3: i <= len',
    case_sensitive: false,
    points: 10,
  },
  {
    id: 'q-r1-2',
    round_id: 1,
    order_index: 2,
    title: 'Async Closure Trap',
    category: 'Output Forensics',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'What is printed to the console when this JavaScript snippet finishes executing?',
    code_snippet: 'for (var i = 0; i < 3; i++) {\n  setTimeout(() => console.log(i), 10);\n}',
    language: 'javascript',
    options: ['0 1 2', '3 3 3', '0 0 0', 'undefined undefined undefined'],
    correct_answer: '3 3 3',
    case_sensitive: false,
    points: 10,
  },
  {
    id: 'q-r1-3',
    round_id: 1,
    order_index: 3,
    title: 'Mutable Default Argument',
    category: 'Logic Flaw',
    difficulty: 'medium',
    question_type: 'mcq',
    prompt: 'Given the Python function below, what does the second call print?',
    code_snippet:
      'def add_token(token, bucket=[]):\n    bucket.append(token)\n    return len(bucket)\n\nprint(add_token("A"))\nprint(add_token("B"))',
    language: 'python',
    options: ['1', '2', '0', 'TypeError'],
    correct_answer: '2',
    case_sensitive: false,
    points: 10,
  },
  {
    id: 'q-r1-4',
    round_id: 1,
    order_index: 4,
    title: 'Timing-Unsafe Token Comparison',
    category: 'Security Audit',
    difficulty: 'medium',
    question_type: 'mcq',
    prompt: 'Why is comparing HMAC signatures using `===` in Node.js flagged during a security audit?',
    code_snippet: 'function verifySig(expected, received) {\n  return expected === received;\n}',
    language: 'javascript',
    options: [
      'It allows prototype pollution',
      'It leaks matching prefix length via timing side-channel',
      'It converts buffers to UTF-16',
      'It throws on hex strings',
    ],
    correct_answer: 'It leaks matching prefix length via timing side-channel',
    case_sensitive: false,
    points: 10,
  },
  {
    id: 'q-r1-5',
    round_id: 1,
    order_index: 5,
    title: 'Constant-Time Buffer API',
    category: 'Code Debugging',
    difficulty: 'medium',
    question_type: 'text',
    prompt:
      'Enter the exact function name in the Node.js `crypto` module that replaces `===` for constant-time comparison of two Buffers.',
    code_snippet: 'const crypto = require("crypto");\n// Replace a === b with crypto.<???>(bufA, bufB)',
    language: 'javascript',
    options: null,
    correct_answer: 'timingSafeEqual',
    case_sensitive: true,
    points: 10,
  },
  {
    id: 'q-r1-6',
    round_id: 1,
    order_index: 6,
    title: 'SQL Parameterization Check',
    category: 'Security Audit',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'Which query construction is vulnerable to SQL injection?',
    code_snippet:
      'A) db.query("SELECT * FROM users WHERE id = $1", [id])\nB) db.query(`SELECT * FROM users WHERE id = ${id}`)\nC) db.query("SELECT * FROM users WHERE id = ?", [id])\nD) knex("users").where({ id })',
    language: 'sql',
    options: ['Option A', 'Option B', 'Option C', 'Option D'],
    correct_answer: 'Option B',
    case_sensitive: false,
    points: 10,
  },
  {
    id: 'q-r2-1',
    round_id: 2,
    order_index: 1,
    title: 'JWT Algorithm Confusion',
    category: 'Vulnerability Hunting',
    difficulty: 'hard',
    question_type: 'mcq',
    prompt:
      'An API verifies JWTs with `jwt.verify(token, publicKey)` without enforcing `algorithms: ["RS256"]`. How can an attacker forge a valid token?',
    code_snippet: '// Server code\nconst payload = jwt.verify(req.token, RSA_PUBLIC_KEY);',
    language: 'javascript',
    options: [
      'Sign with HS256 using the public RSA key as the HMAC secret',
      'Set exp to -1 in the payload',
      'Encode the header in UTF-8',
      'Use a 128-bit nonce in jti',
    ],
    correct_answer: 'Sign with HS256 using the public RSA key as the HMAC secret',
    case_sensitive: false,
    points: 15,
  },
  {
    id: 'q-r2-2',
    round_id: 2,
    order_index: 2,
    title: 'Path Traversal Defense',
    category: 'Security Audit',
    difficulty: 'medium',
    question_type: 'text',
    prompt:
      'Enter the 3-digit HTTP status code an API should return when `path.resolve(SAFE_ROOT, userPath)` escapes `SAFE_ROOT`.',
    code_snippet:
      'const target = path.resolve(SAFE_ROOT, req.query.file);\nif (!target.startsWith(SAFE_ROOT + path.sep)) {\n  return res.status(???).json({ error: "Access denied" });\n}',
    language: 'javascript',
    options: null,
    correct_answer: '403',
    case_sensitive: false,
    points: 15,
  },
];

const DEFAULT_ANNOUNCEMENTS: Announcement[] = [
  {
    id: 'ann-1',
    title: 'Welcome to BUG HUNT 2026',
    body: 'Save your generated Team ID right after registration. Round 1 (60 pts) and Round 2 (90 pts) combine for a 150-point maximum score.',
    priority: 'info',
    pinned: true,
    created_at: new Date().toISOString(),
  },
  {
    id: 'ann-2',
    title: 'Auto-Save & Server Grading Active',
    body: 'Answers auto-save continuously while a round is active. Final scoring runs server-side upon submission.',
    priority: 'warning',
    pinned: false,
    created_at: new Date().toISOString(),
  },
];

function loadState(): LocalState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as LocalState;
    }
  } catch {
    // ignore corrupted local storage and re-seed
  }
  const initial: LocalState = {
    teams: [],
    rounds: DEFAULT_ROUNDS,
    questions: DEFAULT_QUESTIONS,
    submissions: [],
    answers: [],
    announcements: DEFAULT_ANNOUNCEMENTS,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
  return initial;
}

function saveState(state: LocalState) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

async function hashPassword(password: string): Promise<string> {
  const bytes = new TextEncoder().encode(`bh26:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateTeamId(existing: LocalTeamRecord[]): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let candidate = '';
  do {
    let code = '';
    const rand = new Uint32Array(6);
    crypto.getRandomValues(rand);
    for (let i = 0; i < 6; i++) {
      code += chars[rand[i] % chars.length];
    }
    candidate = `BH26-${code}`;
  } while (existing.some((t) => t.team_id === candidate));
  return candidate;
}

function stripPrivateTeamFields(t: LocalTeamRecord): Team {
  const { password_hash: _ph, ...team } = t;
  return team;
}

function stripAnswerKey(q: QuestionAdmin): QuestionPublic {
  const { correct_answer: _ca, case_sensitive: _cs, created_at: _c, ...pub } = q;
  return pub;
}

export const localStore = {
  getRounds(): Round[] {
    return loadState().rounds;
  },

  getAnnouncements(): Announcement[] {
    return [...loadState().announcements].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  },

  getLeaderboard(): LeaderboardEntry[] {
    const state = loadState();
    const sorted = [...state.teams].sort((a, b) => {
      if (b.total_score !== a.total_score) return b.total_score - a.total_score;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
    return sorted.map((t, index) => {
      const subs = state.submissions
        .filter((s) => s.team_uuid === t.id && s.status === 'submitted' && s.submitted_at)
        .map((s) => s.submitted_at!)
        .sort();
      return {
        rank: index + 1,
        team_name: t.team_name,
        college_name: t.college_name,
        round1_score: t.round1_score,
        round2_score: t.round2_score,
        total_score: t.total_score,
        last_submission: subs.length > 0 ? subs[subs.length - 1] : null,
      };
    });
  },

  async registerTeam(payload: RegistrationPayload): Promise<Team> {
    const state = loadState();
    const trimmedName = payload.teamName.trim();
    const trimmedEmail = payload.leaderEmail.trim().toLowerCase();
    if (state.teams.some((t) => t.team_name.toLowerCase() === trimmedName.toLowerCase())) {
      throw new Error(`Team name "${trimmedName}" is already registered.`);
    }
    if (state.teams.some((t) => t.leader_email.toLowerCase() === trimmedEmail)) {
      throw new Error('A team with this team leader email is already registered.');
    }
    const id = crypto.randomUUID();
    const team_id = generateTeamId(state.teams);
    const password_hash = await hashPassword(payload.password);
    const record: LocalTeamRecord = {
      id,
      team_id,
      team_name: trimmedName,
      college_name: payload.collegeName.trim(),
      leader_name: payload.leaderName.trim(),
      leader_email: payload.leaderEmail.trim(),
      leader_phone: payload.leaderPhone.trim(),
      members: payload.members
        .filter((m) => m.name.trim().length > 0)
        .map((m) => ({
          name: m.name.trim(),
          email: m.email.trim(),
          role: 'Member',
        })),
      round1_score: 0,
      round2_score: 0,
      manual_adjustment: 0,
      adjustment_note: '',
      total_score: 0,
      created_at: new Date().toISOString(),
      password_hash,
    };
    state.teams.push(record);
    saveState(state);
    localStorage.setItem(SESSION_KEY, record.id);
    return stripPrivateTeamFields(record);
  },

  async loginTeam(teamId: string, password: string): Promise<Team> {
    const state = loadState();
    const normalized = teamId.trim().toUpperCase();
    const team = state.teams.find((t) => t.team_id === normalized);
    if (!team) {
      throw new Error('Invalid Team ID or password.');
    }
    const hash = await hashPassword(password);
    if (hash !== team.password_hash) {
      throw new Error('Invalid Team ID or password.');
    }
    localStorage.setItem(SESSION_KEY, team.id);
    return stripPrivateTeamFields(team);
  },

  getCurrentTeam(): Team | null {
    const id = localStorage.getItem(SESSION_KEY);
    if (!id) return null;
    const state = loadState();
    const found = state.teams.find((t) => t.id === id);
    return found ? stripPrivateTeamFields(found) : null;
  },

  logoutTeam() {
    localStorage.removeItem(SESSION_KEY);
  },

  getTeamSubmissions(teamUuid: string): RoundSubmission[] {
    return loadState().submissions.filter((s) => s.team_uuid === teamUuid);
  },

  getRoundWorkspace(teamUuid: string, roundId: 1 | 2): RoundWorkspace {
    const state = loadState();
    const round = state.rounds.find((r) => r.id === roundId);
    if (!round) throw new Error(`Round ${roundId} not found.`);

    let submission =
      state.submissions.find((s) => s.team_uuid === teamUuid && s.round_id === roundId) ?? null;

    if (round.status === 'active' && !submission) {
      submission = {
        id: crypto.randomUUID(),
        team_uuid: teamUuid,
        round_id: roundId,
        started_at: new Date().toISOString(),
        submitted_at: null,
        status: 'in_progress',
        score: 0,
      };
      state.submissions.push(submission);
      saveState(state);
    }

    if (!(round.status === 'active' || submission?.status === 'submitted')) {
      return { round, submission, questions: [], answers: {} };
    }

    const questions = state.questions
      .filter((q) => q.round_id === roundId)
      .sort((a, b) => a.order_index - b.order_index)
      .map(stripAnswerKey);

    const answers: Record<string, string> = {};
    for (const ans of state.answers) {
      if (ans.team_uuid === teamUuid && ans.round_id === roundId) {
        answers[ans.question_id] = ans.answer_text;
      }
    }

    return { round, submission, questions, answers };
  },

  saveTeamAnswer(teamUuid: string, roundId: 1 | 2, questionId: string, answerText: string): string {
    const state = loadState();
    const round = state.rounds.find((r) => r.id === roundId);
    if (!round || round.status !== 'active') {
      throw new Error(`Round ${roundId} is not currently active.`);
    }
    const existingSub = state.submissions.find(
      (s) => s.team_uuid === teamUuid && s.round_id === roundId
    );
    if (existingSub?.status === 'submitted') {
      throw new Error(`Round ${roundId} has already been submitted.`);
    }

    const now = new Date().toISOString();
    const idx = state.answers.findIndex(
      (a) => a.team_uuid === teamUuid && a.question_id === questionId
    );
    if (idx >= 0) {
      state.answers[idx] = { ...state.answers[idx], answer_text: answerText, saved_at: now };
    } else {
      state.answers.push({
        team_uuid: teamUuid,
        round_id: roundId,
        question_id: questionId,
        answer_text: answerText,
        saved_at: now,
      });
    }
    saveState(state);
    return now;
  },

  submitRoundAttempt(teamUuid: string, roundId: 1 | 2): SubmitRoundResult {
    const state = loadState();
    const team = state.teams.find((t) => t.id === teamUuid);
    const round = state.rounds.find((r) => r.id === roundId);
    if (!team || !round) throw new Error('Team or round not found.');

    let sub = state.submissions.find((s) => s.team_uuid === teamUuid && s.round_id === roundId);
    if (sub?.status === 'submitted') {
      return {
        round_id: roundId,
        score: sub.score,
        total_score: team.total_score,
        submitted_at: sub.submitted_at!,
        already_submitted: true,
      };
    }

    const questions = state.questions.filter((q) => q.round_id === roundId);
    let rawScore = 0;
    for (const q of questions) {
      const saved = state.answers.find(
        (a) => a.team_uuid === teamUuid && a.question_id === q.id
      );
      const userVal = (saved?.answer_text ?? '').trim();
      const expected = q.correct_answer.trim();
      const isCorrect =
        userVal.length > 0 &&
        (q.case_sensitive
          ? userVal === expected
          : userVal.toLowerCase() === expected.toLowerCase());
      if (isCorrect) rawScore += q.points;
    }

    const otherScore = roundId === 1 ? team.round2_score : team.round1_score;
    const cappedScore = Math.min(round.max_score, rawScore, Math.max(0, 150 - otherScore));
    if (roundId === 1) team.round1_score = cappedScore;
    else team.round2_score = cappedScore;
    team.total_score = Math.min(
      150,
      Math.max(0, team.round1_score + team.round2_score + team.manual_adjustment)
    );

    const now = new Date().toISOString();
    if (!sub) {
      sub = {
        id: crypto.randomUUID(),
        team_uuid: teamUuid,
        round_id: roundId,
        started_at: now,
        submitted_at: now,
        status: 'submitted',
        score: cappedScore,
      };
      state.submissions.push(sub);
    } else {
      sub.status = 'submitted';
      sub.submitted_at = now;
      sub.score = cappedScore;
    }

    saveState(state);
    return {
      round_id: roundId,
      score: cappedScore,
      total_score: team.total_score,
      submitted_at: now,
      already_submitted: false,
    };
  },
};
