import type {
  AdminAttemptReview,
  AdminAttemptReviewItem,
  AdminEndRoundResult,
  AdminOverrideViolationResult,
  Announcement,
  LeaderboardEntry,
  QuestionAdmin,
  QuestionPublic,
  RecordViolationResult,
  RegistrationPayload,
  Round,
  RoundSubmission,
  RoundWorkspace,
  SubmitRoundResult,
  TabViolation,
  Team,
} from '../types/competition';
import { normalizeOutputAnswer } from './answerNormalization';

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

interface LocalAllocationRecord {
  team_uuid: string;
  round_id: 1 | 2;
  question_id: string;
  order_index: number;
  shuffled_options: string[] | null;
}

interface LocalState {
  teams: LocalTeamRecord[];
  rounds: Round[];
  questions: QuestionAdmin[];
  submissions: RoundSubmission[];
  answers: LocalAnswerRecord[];
  announcements: Announcement[];
  violations?: TabViolation[];
  allocations?: LocalAllocationRecord[];
}

const DEFAULT_ROUNDS: Round[] = [
  {
    id: 1,
    title: 'ROUND 1 – BUG SPOTTER',
    subtitle: '20 MCQ Challenges • 2 Marks Each • 30 Minutes',
    description:
      'Identify syntax errors, off-by-one flaws, logic bugs, and security pitfalls across 20 MCQs (8 Easy, 8 Medium, 4 Hard). All teams qualify for Round 2.',
    status: 'active',
    duration_minutes: 30,
    max_score: 40,
    starts_at: new Date().toISOString(),
    ends_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
  },
  {
    id: 2,
    title: 'ROUND 2 – DEBUG SPRINT',
    subtitle: '20 Output Prediction Problems • 5 Marks Each • 60 Minutes',
    description:
      'Predict the exact multiline console output for 20 code challenges (6 Easy, 8 Medium, 6 Hard • 5 marks each). 5 teams are eliminated after Round 2.',
    status: 'upcoming',
    duration_minutes: 60,
    max_score: 100,
    starts_at: null,
    ends_at: null,
  },
];

const DEFAULT_QUESTIONS: QuestionAdmin[] = [
  // ROUND 1: BUG SPOTTER (20 MCQs x 2 marks = 40 marks | 8 Easy, 8 Medium, 4 Hard)
  {
    id: '11111111-2026-4001-8001-000000000001',
    round_id: 1,
    order_index: 1,
    title: 'Off-by-One Loop Bound',
    category: 'Memory & Loops',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'Which change fixes the out-of-bounds array read in this C function?',
    code_snippet:
      'int sum(int arr[], int n) {\n    int total = 0;\n    for (int i = 0; i <= n; i++) {\n        total += arr[i];\n    }\n    return total;\n}',
    language: 'c',
    options: [
      'Change i <= n to i < n',
      'Change int total = 0; to int total = 1;',
      'Change int i = 0 to int i = 1',
      'Change arr[i] to arr[i - 1]',
    ],
    correct_answer: 'Change i <= n to i < n',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000002',
    round_id: 1,
    order_index: 2,
    title: 'Assignment in Condition',
    category: 'Syntax & Operators',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'Why does this Python function fail with a SyntaxError?',
    code_snippet: 'def is_admin(role):\n    if role = "admin":\n        return True\n    return False',
    language: 'python',
    options: [
      'Line 2 uses assignment (=) instead of equality comparison (==)',
      'Line 1 is missing a return type annotation',
      'Line 3 uses True instead of true',
      'Line 4 must be inside an else block',
    ],
    correct_answer: 'Line 2 uses assignment (=) instead of equality comparison (==)',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000003',
    round_id: 1,
    order_index: 3,
    title: 'Premature Loop Return',
    category: 'Control Flow',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'What bug breaks containsNegative([3, -1, 5])?',
    code_snippet:
      'function containsNegative(nums) {\n  for (let i = 0; i < nums.length; i++) {\n    if (nums[i] < 0) return true;\n    else return false;\n  }\n  return false;\n}',
    language: 'javascript',
    options: [
      'The else branch exits on the first iteration before checking later elements',
      'nums.length skips index 0 in JavaScript',
      'i++ increments i before the condition is evaluated',
      'Comparisons with 0 always coerce to strings',
    ],
    correct_answer: 'The else branch exits on the first iteration before checking later elements',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000004',
    round_id: 1,
    order_index: 4,
    title: 'Java String Identity Check',
    category: 'Object Comparison',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'Why can checkPin("2026") return false in Java?',
    code_snippet:
      'boolean checkPin(String input) {\n    String expected = new String("2026");\n    return input == expected;\n}',
    language: 'java',
    options: [
      '== compares object references rather than string contents; .equals() should be used',
      'String objects cannot store numeric characters in Java',
      'The method must return Boolean instead of boolean',
      'new String("2026") automatically appends a newline',
    ],
    correct_answer: '== compares object references rather than string contents; .equals() should be used',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000005',
    round_id: 1,
    order_index: 5,
    title: 'Missing Switch Break',
    category: 'Control Flow',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'What causes fee(1) to incorrectly return 200?',
    code_snippet:
      'int fee(int tier) {\n    int amount = 0;\n    switch (tier) {\n        case 1: amount = 100;\n        case 2: amount = 200; break;\n        default: amount = 50;\n    }\n    return amount;\n}',
    language: 'c',
    options: [
      'case 1 is missing a break statement, causing fall-through into case 2',
      'default must appear before case 1',
      'switch statements in C do not support int variables',
      'amount is re-declared inside case 2',
    ],
    correct_answer: 'case 1 is missing a break statement, causing fall-through into case 2',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000006',
    round_id: 1,
    order_index: 6,
    title: 'Mutating List During Iteration',
    category: 'Data Structures',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'Why does evens end up as [4] instead of []?',
    code_snippet: 'evens = [2, 4, 6]\nfor x in evens:\n    evens.remove(x)\nprint(evens)',
    language: 'python',
    options: [
      'Removing items while iterating shifts indices forward, skipping elements',
      'remove() deletes by index rather than by value in Python',
      'for loops iterate in reverse order by default',
      'Lists in Python are immutable inside loops',
    ],
    correct_answer: 'Removing items while iterating shifts indices forward, skipping elements',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000007',
    round_id: 1,
    order_index: 7,
    title: 'SQL NULL Equality Pitfall',
    category: 'SQL Debugging',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'Why does this SQL query always return zero rows even when deleted_at contains NULL values?',
    code_snippet: 'SELECT team_name\nFROM teams\nWHERE deleted_at = NULL;',
    language: 'sql',
    options: [
      'In SQL, = NULL evaluates to UNKNOWN; IS NULL must be used',
      'WHERE clauses cannot filter timestamp columns',
      "NULL must be wrapped in quotes like 'NULL'",
      'SELECT DISTINCT is required before checking NULL',
    ],
    correct_answer: 'In SQL, = NULL evaluates to UNKNOWN; IS NULL must be used',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000008',
    round_id: 1,
    order_index: 8,
    title: 'Missing Recursion Base Case',
    category: 'Recursion',
    difficulty: 'easy',
    question_type: 'mcq',
    prompt: 'What runtime error occurs when calling countdown(5)?',
    code_snippet: 'int countdown(int n) {\n    return countdown(n - 1);\n}',
    language: 'cpp',
    options: [
      'Stack overflow due to infinite recursion without a base case',
      'Integer division by zero',
      'Compile-time type mismatch on n - 1',
      'Null pointer dereference on return',
    ],
    correct_answer: 'Stack overflow due to infinite recursion without a base case',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000009',
    round_id: 1,
    order_index: 9,
    title: 'Mutable Default Argument',
    category: 'Logic Flaw',
    difficulty: 'medium',
    question_type: 'mcq',
    prompt: 'What bug occurs when append_item("a") and then append_item("b") are called without passing target?',
    code_snippet: 'def append_item(val, target=[]):\n    target.append(val)\n    return target',
    language: 'python',
    options: [
      'The default list is created once at definition time and shared across calls, returning ["a", "b"]',
      'Python throws a NameError on the second call',
      'target is reset to None after the first return',
      'append() overwrites index 0 when target is defaulted',
    ],
    correct_answer:
      'The default list is created once at definition time and shared across calls, returning ["a", "b"]',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000010',
    round_id: 1,
    order_index: 10,
    title: 'Lexicographical Numeric Sort',
    category: 'Standard Library Bug',
    difficulty: 'medium',
    question_type: 'mcq',
    prompt: 'What causes scores.sort() to produce [10, 100, 2, 40] instead of ascending numeric order?',
    code_snippet: 'const scores = [10, 2, 100, 40];\nscores.sort();',
    language: 'javascript',
    options: [
      'Array.prototype.sort() converts elements to UTF-16 strings without a comparator function',
      'JavaScript arrays sort descending unless reverse() is called',
      'sort() only sorts odd-indexed elements without a callback',
      '100 overflows 8-bit array slots',
    ],
    correct_answer:
      'Array.prototype.sort() converts elements to UTF-16 strings without a comparator function',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000011',
    round_id: 1,
    order_index: 11,
    title: 'Dangling Stack Pointer',
    category: 'Memory Safety',
    difficulty: 'medium',
    question_type: 'mcq',
    prompt: 'What memory defect does get_banner() introduce?',
    code_snippet: 'char *get_banner(void) {\n    char buf[16] = "BUGHUNT26";\n    return buf;\n}',
    language: 'c',
    options: [
      'Returning the address of a stack-allocated array creates a dangling pointer after return',
      'char buf[16] is too small to store "BUGHUNT26" and its null terminator',
      'String literals cannot initialize char arrays in C',
      'void parameter lists forbid return statements',
    ],
    correct_answer:
      'Returning the address of a stack-allocated array creates a dangling pointer after return',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000012',
    round_id: 1,
    order_index: 12,
    title: 'Timing-Unsafe Secret Compare',
    category: 'Security Audit',
    difficulty: 'medium',
    question_type: 'mcq',
    prompt: 'Which security vulnerability affects verifySignature when comparing HMAC digests?',
    code_snippet: 'function verifySignature(provided, expected) {\n  return provided === expected;\n}',
    language: 'javascript',
    options: [
      'Timing side-channel leak because === returns early on the first mismatched byte',
      'Type coercion allows arrays to match hexadecimal strings',
      'Strict equality mutates the expected buffer in memory',
      '=== is vulnerable to SQL injection',
    ],
    correct_answer: 'Timing side-channel leak because === returns early on the first mismatched byte',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000013',
    round_id: 1,
    order_index: 13,
    title: 'Interpolated SQL Query',
    category: 'Security Audit',
    difficulty: 'medium',
    question_type: 'mcq',
    prompt: 'Which bug allows an attacker to manipulate the SQL query structure?',
    code_snippet:
      "const query = `SELECT * FROM teams WHERE team_id = '${req.body.teamId}'`;\nawait db.query(query);",
    language: 'javascript',
    options: [
      'Unsanitized string interpolation lets input inject SQL syntax; parameterized queries ($1) are required',
      'Single quotes inside backticks disable WHERE filtering',
      'await cannot precede db.query in an async handler',
      'SELECT * fails when used with uppercase team IDs',
    ],
    correct_answer:
      'Unsanitized string interpolation lets input inject SQL syntax; parameterized queries ($1) are required',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000014',
    round_id: 1,
    order_index: 14,
    title: 'Integer Division Truncation',
    category: 'Numeric Arithmetic',
    difficulty: 'medium',
    question_type: 'mcq',
    prompt: 'Why does percent(3, 4) return 0.0 instead of 75.0?',
    code_snippet:
      'double percent(int part, int whole) {\n    double ratio = part / whole;\n    return ratio * 100.0;\n}',
    language: 'c',
    options: [
      'part / whole performs integer division and truncates to 0 before conversion to double',
      '100.0 overflows the double return register',
      'ratio must be declared static to preserve decimals',
      'double cannot multiply integer values in C',
    ],
    correct_answer:
      'part / whole performs integer division and truncates to 0 before conversion to double',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000015',
    round_id: 1,
    order_index: 15,
    title: 'Unawaited Async forEach',
    category: 'Async & Concurrency',
    difficulty: 'medium',
    question_type: 'mcq',
    prompt: 'Why does saveAll return "done" before all persist(item) promises finish?',
    code_snippet:
      "async function saveAll(items) {\n  items.forEach(async (item) => {\n    await persist(item);\n  });\n  return 'done';\n}",
    language: 'javascript',
    options: [
      'Array.prototype.forEach ignores returned promises and does not await async callbacks',
      'async arrow functions cannot contain await expressions',
      'forEach executes items sequentially in reverse order',
      'persist(item) is cancelled automatically when a function returns a string',
    ],
    correct_answer:
      'Array.prototype.forEach ignores returned promises and does not await async callbacks',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000016',
    round_id: 1,
    order_index: 16,
    title: 'Recursive Merge Prototype Pollution',
    category: 'Security Audit',
    difficulty: 'medium',
    question_type: 'mcq',
    prompt: 'Which flaw allows an attacker-controlled JSON object to modify Object.prototype?',
    code_snippet:
      "function merge(dst, src) {\n  for (const key in src) {\n    if (typeof src[key] === 'object' && src[key] !== null) {\n      dst[key] = dst[key] || {};\n      merge(dst[key], src[key]);\n    } else {\n      dst[key] = src[key];\n    }\n  }\n}",
    language: 'javascript',
    options: [
      'Failing to block dangerous keys like __proto__, constructor, and prototype during deep copy',
      'Using for...in instead of Object.values on src',
      'Checking src[key] !== null before typeof',
      'Recursively calling merge without a try/catch block',
    ],
    correct_answer:
      'Failing to block dangerous keys like __proto__, constructor, and prototype during deep copy',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000017',
    round_id: 1,
    order_index: 17,
    title: 'Non-Atomic Balance Race (TOCTOU)',
    category: 'Concurrency & Security',
    difficulty: 'hard',
    question_type: 'mcq',
    prompt: 'How can two simultaneous requests exploit redeemVoucher to double-spend the balance?',
    code_snippet:
      "async function redeemVoucher(userId, amount) {\n  const row = await db.query('SELECT balance FROM wallets WHERE id = $1', [userId]);\n  if (row.balance >= amount) {\n    await db.query('UPDATE wallets SET balance = balance - $1 WHERE id = $2', [amount, userId]);\n  }\n}",
    language: 'javascript',
    options: [
      'Both requests read the initial balance before either executes UPDATE, causing a TOCTOU race condition',
      'Parameterized $1 placeholders are evaluated asynchronously on the client',
      'SELECT queries implicitly lock the entire wallets table in autocommit mode',
      'UPDATE statements fail silently when balance reaches 0',
    ],
    correct_answer:
      'Both requests read the initial balance before either executes UPDATE, causing a TOCTOU race condition',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000018',
    round_id: 1,
    order_index: 18,
    title: 'JWT Algorithm Confusion',
    category: 'Authentication Security',
    difficulty: 'hard',
    question_type: 'mcq',
    prompt: 'Why is omitting algorithms: ["RS256"] dangerous when verifying asymmetric JWTs?',
    code_snippet: 'function verifyJwt(token, rsaPublicKey) {\n  return jwt.verify(token, rsaPublicKey);\n}',
    language: 'javascript',
    options: [
      'An attacker can set header alg to HS256 and sign the token using the known rsaPublicKey as an HMAC secret',
      'Omitting algorithms automatically caches decoded payloads in global memory',
      'jwt.verify switches to AES encryption without a private key',
      'The RS256 public key reveals the server TLS session ticket',
    ],
    correct_answer:
      'An attacker can set header alg to HS256 and sign the token using the known rsaPublicKey as an HMAC secret',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000019',
    round_id: 1,
    order_index: 19,
    title: 'Allocation Width Truncation',
    category: 'Memory & Arithmetic',
    difficulty: 'hard',
    question_type: 'mcq',
    prompt: 'What happens on 64-bit systems if count = 0x10000001 and elem_size = 16?',
    code_snippet:
      'void *alloc_records(size_t count, size_t elem_size) {\n    unsigned int total = (unsigned int)(count * elem_size);\n    return malloc(total);\n}',
    language: 'c',
    options: [
      'Casting to 32-bit unsigned int wraps total to a tiny allocation (16 bytes), causing a heap buffer overflow on write',
      'malloc rounds total up to the next power of 2 safely',
      'count * elem_size throws a hardware divide-by-zero trap',
      'malloc always returns NULL whenever the size exceeds 4 GB',
    ],
    correct_answer:
      'Casting to 32-bit unsigned int wraps total to a tiny allocation (16 bytes), causing a heap buffer overflow on write',
    case_sensitive: false,
    points: 2,
  },
  {
    id: '11111111-2026-4001-8001-000000000020',
    round_id: 1,
    order_index: 20,
    title: 'Path Prefix Traversal Bypass',
    category: 'Filesystem Security',
    difficulty: 'hard',
    question_type: 'mcq',
    prompt: 'Which crafted userFile input bypasses this startsWith check to escape /var/app/uploads?',
    code_snippet:
      "const target = path.resolve('/var/app/uploads', userFile);\nif (!target.startsWith('/var/app/uploads')) {\n  throw new Error('Forbidden');\n}",
    language: 'javascript',
    options: [
      '../uploads_secret/keys.txt passes because /var/app/uploads_secret/keys.txt starts with /var/app/uploads',
      './logo.png fails because single dots resolve to root /',
      'uploads\\file.txt passes because resolve ignores forward slashes',
      'An empty string resolves directly to /etc/passwd',
    ],
    correct_answer:
      '../uploads_secret/keys.txt passes because /var/app/uploads_secret/keys.txt starts with /var/app/uploads',
    case_sensitive: false,
    points: 2,
  },

  // ROUND 2: DEBUG SPRINT (20 multiline output prediction questions x 5 marks = 100 marks | 6 Easy, 8 Medium, 6 Hard)
  {
    id: '22222222-2026-4002-8002-000000000001',
    round_id: 2,
    order_index: 1,
    title: 'Parity Branch Trace',
    category: 'Output Prediction',
    difficulty: 'easy',
    question_type: 'text',
    prompt: 'Predict the exact multiline output printed to stdout by this Python snippet.',
    code_snippet:
      'for i in range(1, 5):\n    if i % 2 == 0:\n        print(f"E:{i * 2}")\n    else:\n        print(f"O:{i}")',
    language: 'python',
    options: null,
    correct_answer: 'O:1\nE:4\nO:3\nE:8',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000002',
    round_id: 2,
    order_index: 2,
    title: 'Array Slice & Reverse Join',
    category: 'Output Prediction',
    difficulty: 'easy',
    question_type: 'text',
    prompt: 'Predict the exact multiline console output produced by this JavaScript code.',
    code_snippet:
      "const tags = ['alpha', 'beta', 'gamma', 'delta'];\nconst picked = tags.slice(1, 3);\nconsole.log(picked.join('-'));\nconsole.log(tags.length);\nconsole.log(picked.reverse().join(' | '));",
    language: 'javascript',
    options: null,
    correct_answer: 'beta-gamma\n4\ngamma | beta',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000003',
    round_id: 2,
    order_index: 3,
    title: 'Pointer Arithmetic Trace',
    category: 'Output Prediction',
    difficulty: 'easy',
    question_type: 'text',
    prompt: 'Predict the exact multiline output printed by this C program.',
    code_snippet:
      '#include <stdio.h>\nint main(void) {\n    int a = 5, b = 9;\n    int *p = &a;\n    *p += b;\n    b = *p - b;\n    printf("a=%d\\n", a);\n    printf("b=%d\\n", b);\n    return 0;\n}',
    language: 'c',
    options: null,
    correct_answer: 'a=14\nb=5',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000004',
    round_id: 2,
    order_index: 4,
    title: 'List Alias vs Shallow Copy',
    category: 'Output Prediction',
    difficulty: 'medium',
    question_type: 'text',
    prompt: 'Predict the exact multiline stdout printed by this Python reference/copy example.',
    code_snippet: 'a = [10, 20, 30]\nb = a\nc = a[:]\nb[1] = 99\nc.append(40)\nprint(a)\nprint(b)\nprint(c)',
    language: 'python',
    options: null,
    correct_answer: '[10, 99, 30]\n[10, 99, 30]\n[10, 20, 30, 40]',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000005',
    round_id: 2,
    order_index: 5,
    title: 'Event Loop Scheduling Order',
    category: 'Output Prediction',
    difficulty: 'medium',
    question_type: 'text',
    prompt: 'Predict the exact execution order printed to the JavaScript console.',
    code_snippet:
      "console.log('Start');\nsetTimeout(() => console.log('Timer'), 0);\nPromise.resolve().then(() => console.log('Promise'));\nconsole.log('End');",
    language: 'javascript',
    options: null,
    correct_answer: 'Start\nEnd\nPromise\nTimer',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000006',
    round_id: 2,
    order_index: 6,
    title: 'Sorted Log Frequency Table',
    category: 'Output Prediction',
    difficulty: 'medium',
    question_type: 'text',
    prompt: 'Predict the exact multiline stdout printed by this Python log aggregator.',
    code_snippet:
      'logs = ["WARN", "INFO", "WARN", "ERR", "INFO", "WARN"]\ncounts = {}\nfor lvl in logs:\n    counts[lvl] = counts.get(lvl, 0) + 1\nfor k in sorted(counts):\n    print(f"{k}={counts[k]}")',
    language: 'python',
    options: null,
    correct_answer: 'ERR=1\nINFO=2\nWARN=3',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000007',
    round_id: 2,
    order_index: 7,
    title: 'Independent Closure Counters',
    category: 'Output Prediction',
    difficulty: 'medium',
    question_type: 'text',
    prompt: 'Predict the exact multiline console output produced by these two closure instances.',
    code_snippet:
      'function makeCounter(start) {\n  let n = start;\n  return () => ++n;\n}\nconst c1 = makeCounter(10);\nconst c2 = makeCounter(20);\nconsole.log(c1());\nconsole.log(c1());\nconsole.log(c2());',
    language: 'javascript',
    options: null,
    correct_answer: '11\n12\n21',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000008',
    round_id: 2,
    order_index: 8,
    title: 'Async Await & Microtask Interleaving',
    category: 'Output Prediction',
    difficulty: 'hard',
    question_type: 'text',
    prompt: 'Predict the exact multiline console output of this async JavaScript execution trace.',
    code_snippet:
      "async function probe() {\n  console.log('P1');\n  await Promise.resolve();\n  console.log('P2');\n}\nconsole.log('M1');\nprobe();\nPromise.resolve().then(() => console.log('T1'));\nconsole.log('M2');",
    language: 'javascript',
    options: null,
    correct_answer: 'M1\nP1\nM2\nP2\nT1',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000009',
    round_id: 2,
    order_index: 9,
    title: 'Recursive Call Stack Unwinding',
    category: 'Output Prediction',
    difficulty: 'hard',
    question_type: 'text',
    prompt: 'Predict the exact multiline output generated as fold(3) descends and unwinds.',
    code_snippet:
      'def fold(n):\n    if n <= 1:\n        print(f"base:{n}")\n        return n\n    print(f"pre:{n}")\n    res = n + fold(n - 1)\n    print(f"post:{n}->{res}")\n    return res\n\nprint(f"final:{fold(3)}")',
    language: 'python',
    options: null,
    correct_answer: 'pre:3\npre:2\nbase:1\npost:2->3\npost:3->6\nfinal:6',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000010',
    round_id: 2,
    order_index: 10,
    title: 'Static Accumulator & Bitwise XOR',
    category: 'Output Prediction',
    difficulty: 'hard',
    question_type: 'text',
    prompt: 'Predict the exact multiline output printed by this C function with a static accumulator.',
    code_snippet:
      '#include <stdio.h>\nint step(int x) {\n    static int acc = 1;\n    acc = (acc << 1) ^ x;\n    return acc;\n}\nint main(void) {\n    for (int i = 1; i <= 3; i++) {\n        printf("step%d=%d\\n", i, step(i));\n    }\n    return 0;\n}',
    language: 'c',
    options: null,
    correct_answer: 'step1=3\nstep2=4\nstep3=11',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000011',
    round_id: 2,
    order_index: 11,
    title: 'String Slicing & Case Transform',
    category: 'Output Prediction',
    difficulty: 'easy',
    question_type: 'text',
    prompt: 'Predict the exact multiline output printed to stdout by this Python slicing snippet.',
    code_snippet: 'word = "CyberSecurity"\nprint(word[:5].upper())\nprint(word[5:].lower())\nprint(len(word))',
    language: 'python',
    options: null,
    correct_answer: 'CYBER\nsecurity\n13',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000012',
    round_id: 2,
    order_index: 12,
    title: 'Filter, Map & Reduce Pipeline',
    category: 'Output Prediction',
    difficulty: 'easy',
    question_type: 'text',
    prompt: 'Predict the exact multiline console output produced by this JavaScript array pipeline.',
    code_snippet:
      "const vals = [3, 8, 2, 7, 4];\nconst evens = vals.filter((x) => x % 2 === 0);\nconsole.log(evens.join(','));\nconsole.log(evens.map((x) => x * 10).join(' '));\nconsole.log(evens.reduce((a, b) => a + b, 0));",
    language: 'javascript',
    options: null,
    correct_answer: '8,2,4\n80 20 40\n14',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000013',
    round_id: 2,
    order_index: 13,
    title: 'Pre and Post Increment Trace',
    category: 'Output Prediction',
    difficulty: 'easy',
    question_type: 'text',
    prompt: 'Predict the exact multiline output printed by this C increment operator trace.',
    code_snippet:
      '#include <stdio.h>\nint main(void) {\n    int x = 4, y = 10;\n    int r1 = ++x + y--;\n    int r2 = x++ + --y;\n    printf("r1=%d\\n", r1);\n    printf("r2=%d\\n", r2);\n    printf("end:%d,%d\\n", x, y);\n    return 0;\n}',
    language: 'c',
    options: null,
    correct_answer: 'r1=15\nr2=13\nend:6,8',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000014',
    round_id: 2,
    order_index: 14,
    title: 'Tuple Unpacking State Swap',
    category: 'Output Prediction',
    difficulty: 'medium',
    question_type: 'text',
    prompt: 'Predict the exact multiline stdout printed by this Python tuple-unpacking loop.',
    code_snippet: 'a, b = 1, 2\nfor step in range(1, 4):\n    a, b = b, a + b\n    print(f"{step}:{a},{b}")',
    language: 'python',
    options: null,
    correct_answer: '1:2,3\n2:3,5\n3:5,8',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000015',
    round_id: 2,
    order_index: 15,
    title: 'Destructuring Defaults & Object Spread',
    category: 'Output Prediction',
    difficulty: 'medium',
    question_type: 'text',
    prompt: 'Predict the exact multiline console output from this JavaScript spread & destructuring trace.',
    code_snippet:
      "const base = { host: 'localhost', port: 3000, tls: false };\nconst prod = { ...base, port: 8443, tls: true };\nconst { host, port = 80, region = 'ap-south' } = prod;\nconsole.log(`${host}:${port}`);\nconsole.log(`tls=${prod.tls}`);\nconsole.log(`region=${region}`);",
    language: 'javascript',
    options: null,
    correct_answer: 'localhost:8443\ntls=true\nregion=ap-south',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000016',
    round_id: 2,
    order_index: 16,
    title: 'Exception Try Else Finally Flow',
    category: 'Output Prediction',
    difficulty: 'medium',
    question_type: 'text',
    prompt: 'Predict the exact multiline stdout printed across both divide() calls.',
    code_snippet:
      'def divide(a, b):\n    try:\n        res = a // b\n    except ZeroDivisionError:\n        print("ZERO_ERR")\n    else:\n        print(f"OK:{res}")\n    finally:\n        print("CLEANUP")\n\ndivide(15, 4)\ndivide(10, 0)',
    language: 'python',
    options: null,
    correct_answer: 'OK:3\nCLEANUP\nZERO_ERR\nCLEANUP',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000017',
    round_id: 2,
    order_index: 17,
    title: 'Block Scope Variable Shadowing',
    category: 'Output Prediction',
    difficulty: 'medium',
    question_type: 'text',
    prompt: 'Predict the exact multiline console output produced by this JavaScript lexical scoping snippet.',
    code_snippet:
      "let mode = 'GLOBAL';\nfunction check(flag) {\n  if (flag) {\n    let mode = 'LOCAL';\n    console.log('in:' + mode);\n  }\n  console.log('fn:' + mode);\n}\ncheck(true);\nconsole.log('top:' + mode);",
    language: 'javascript',
    options: null,
    correct_answer: 'in:LOCAL\nfn:GLOBAL\ntop:GLOBAL',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000018',
    round_id: 2,
    order_index: 18,
    title: 'Promise Chain Throw Recovery',
    category: 'Output Prediction',
    difficulty: 'hard',
    question_type: 'text',
    prompt: 'Predict the exact multiline console output produced by this JavaScript promise chain.',
    code_snippet:
      "Promise.resolve(2)\n  .then((n) => {\n    console.log('T1:' + n);\n    return n * 3;\n  })\n  .then((n) => {\n    console.log('T2:' + n);\n    throw new Error('BOOM');\n  })\n  .catch((err) => {\n    console.log('ERR:' + err.message);\n    return 99;\n  })\n  .then((n) => {\n    console.log('FINAL:' + n);\n  });",
    language: 'javascript',
    options: null,
    correct_answer: 'T1:2\nT2:6\nERR:BOOM\nFINAL:99',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000019',
    round_id: 2,
    order_index: 19,
    title: 'Lazy Generator Consumption Trace',
    category: 'Output Prediction',
    difficulty: 'hard',
    question_type: 'text',
    prompt: 'Predict the exact multiline stdout printed when this Python generator is consumed step by step.',
    code_snippet:
      'def gen_codes(limit):\n    for i in range(1, limit + 1):\n        print(f"gen:{i}")\n        yield i * 10\n\ng = gen_codes(3)\nfirst = next(g)\nrest = list(g)\nprint(f"first={first}")\nprint(f"rest={rest}")',
    language: 'python',
    options: null,
    correct_answer: 'gen:1\ngen:2\ngen:3\nfirst=10\nrest=[20, 30]',
    case_sensitive: true,
    points: 5,
  },
  {
    id: '22222222-2026-4002-8002-000000000020',
    round_id: 2,
    order_index: 20,
    title: 'Pointer Offset & Bitmask Builder',
    category: 'Output Prediction',
    difficulty: 'hard',
    question_type: 'text',
    prompt: 'Predict the exact multiline output printed by this C pointer offset and bitmask loop.',
    code_snippet:
      '#include <stdio.h>\nint main(void) {\n    int data[] = {4, 7, 12, 15, 22};\n    int *ptr = data + 1;\n    int mask = 0;\n    for (int i = 0; i < 3; i++) {\n        int val = *(ptr + i);\n        printf("idx%d=%d\\n", i, val);\n        mask |= (val & 1) << i;\n    }\n    printf("mask=%d\\n", mask);\n    return 0;\n}',
    language: 'c',
    options: null,
    correct_answer: 'idx0=7\nidx1=12\nidx2=15\nmask=5',
    case_sensitive: true,
    points: 5,
  },
];

const DEFAULT_ANNOUNCEMENTS: Announcement[] = [
  {
    id: 'ann-1',
    title: 'Welcome to BUG HUNT 2026',
    body: 'Save your generated Team ID right after registration. Round 1 – Bug Spotter (20 MCQs, 40 marks, 30 min) and Round 2 – Debug Sprint (20 output predictions, 100 marks, 60 min) total 140 marks. 5 teams are eliminated after Round 2.',
    priority: 'info',
    pinned: true,
    created_at: new Date().toISOString(),
  },
  {
    id: 'ann-2',
    title: 'Auto-Save & Server Grading Active',
    body: 'Answers auto-save continuously while a round is active. Round 2 normalizes line endings and trailing whitespace while preserving internal spaces, line breaks, and capitalization.',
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
    violations: [],
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
  return initial;
}

function broadcastLocalSync() {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel('bughunt2026_sync');
      bc.postMessage({ type: 'local_sync', at: Date.now() });
      bc.close();
    }
  } catch {
    // ignore BroadcastChannel failures in restricted environments
  }
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bughunt2026_sync'));
    }
  } catch {
    // ignore in Node test runner
  }
}

function saveState(state: LocalState) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  broadcastLocalSync();
}

function syncTeamScoresInternal(state: LocalState, team: LocalTeamRecord) {
  const penalty = state.submissions
    .filter((s) => s.team_uuid === team.id)
    .reduce((acc, s) => acc + (s.penalty_applied ?? 0), 0);
  team.violation_penalty = Math.min(140, Math.max(0, penalty));
  team.total_score = Math.min(
    140,
    Math.max(
      0,
      team.round1_score + team.round2_score + team.manual_adjustment - team.violation_penalty
    )
  );
}

function shuffleCopy<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function allocateTeamRoundQuestions(
  state: LocalState,
  teamUuid: string,
  roundId: 1 | 2
): LocalAllocationRecord[] {
  state.allocations = state.allocations ?? [];
  const existing = state.allocations
    .filter((a) => a.team_uuid === teamUuid && a.round_id === roundId)
    .sort((a, b) => a.order_index - b.order_index);
  if (existing.length > 0) return existing;

  const quotas =
    roundId === 1
      ? { easy: 8, medium: 8, hard: 4, total: 20 }
      : { easy: 6, medium: 8, hard: 6, total: 20 };

  const roundPool = state.questions.filter((q) => q.round_id === roundId);
  const pickedIds = new Set<string>();
  const picked: QuestionAdmin[] = [];

  for (const diff of ['easy', 'medium', 'hard'] as const) {
    const bucket = shuffleCopy(roundPool.filter((q) => q.difficulty === diff));
    for (const q of bucket.slice(0, quotas[diff])) {
      picked.push(q);
      pickedIds.add(q.id);
    }
  }

  if (picked.length < quotas.total) {
    const remaining = shuffleCopy(roundPool.filter((q) => !pickedIds.has(q.id)));
    for (const q of remaining.slice(0, quotas.total - picked.length)) {
      picked.push(q);
      pickedIds.add(q.id);
    }
  }

  const ordered = shuffleCopy(picked);
  const created: LocalAllocationRecord[] = ordered.map((q, idx) => ({
    team_uuid: teamUuid,
    round_id: roundId,
    question_id: q.id,
    order_index: idx + 1,
    shuffled_options:
      q.question_type === 'mcq' && Array.isArray(q.options) ? shuffleCopy(q.options) : null,
  }));

  state.allocations.push(...created);
  return created;
}

function getAllocatedQuestionsForAttempt(
  state: LocalState,
  teamUuid: string,
  roundId: 1 | 2
): Array<{ question: QuestionAdmin; order_index: number; options: string[] | null }> {
  const allocs = (state.allocations ?? [])
    .filter((a) => a.team_uuid === teamUuid && a.round_id === roundId)
    .sort((a, b) => a.order_index - b.order_index);

  if (allocs.length > 0) {
    const result: Array<{ question: QuestionAdmin; order_index: number; options: string[] | null }> = [];
    for (const a of allocs) {
      const q = state.questions.find((item) => item.id === a.question_id);
      if (q) {
        result.push({
          question: q,
          order_index: a.order_index,
          options: a.shuffled_options ?? q.options,
        });
      }
    }
    return result;
  }

  return state.questions
    .filter((q) => q.round_id === roundId)
    .sort((a, b) => a.order_index - b.order_index)
    .map((q) => ({ question: q, order_index: q.order_index, options: q.options }));
}

function gradeSubmissionInternal(
  state: LocalState,
  team: LocalTeamRecord,
  round: Round,
  nowIso: string,
  lockReason?: string
): { score: number; submission: RoundSubmission } {
  const roundId = round.id;
  let sub = state.submissions.find((s) => s.team_uuid === team.id && s.round_id === roundId);
  const items = getAllocatedQuestionsForAttempt(state, team.id, roundId);
  let rawScore = 0;
  for (const { question: q } of items) {
    const saved = state.answers.find(
      (a) => a.team_uuid === team.id && a.question_id === q.id
    );
    const userVal =
      q.question_type === 'text'
        ? normalizeOutputAnswer(saved?.answer_text ?? '')
        : (saved?.answer_text ?? '').trim();
    const expected =
      q.question_type === 'text'
        ? normalizeOutputAnswer(q.correct_answer)
        : q.correct_answer.trim();
    const isCorrect =
      userVal.length > 0 &&
      (q.case_sensitive
        ? userVal === expected
        : userVal.toLowerCase() === expected.toLowerCase());
    if (isCorrect) rawScore += q.points;
  }

  const otherScore = roundId === 1 ? team.round2_score : team.round1_score;
  const cappedScore = Math.min(round.max_score, rawScore, Math.max(0, 140 - otherScore));
  if (roundId === 1) team.round1_score = cappedScore;
  else team.round2_score = cappedScore;
  syncTeamScoresInternal(state, team);

  if (!sub) {
    sub = {
      id: crypto.randomUUID(),
      team_uuid: team.id,
      round_id: roundId,
      started_at: nowIso,
      submitted_at: nowIso,
      remaining_seconds: 0,
      status: 'submitted',
      score: cappedScore,
      violation_count: 0,
      penalty_applied: 0,
      is_locked: Boolean(lockReason),
      locked_reason: lockReason ?? null,
    };
    state.submissions.push(sub);
  } else {
    sub.status = 'submitted';
    sub.submitted_at = sub.submitted_at ?? nowIso;
    sub.remaining_seconds = 0;
    sub.paused_at = null;
    sub.score = cappedScore;
    if (lockReason) {
      sub.is_locked = true;
      sub.locked_reason = sub.locked_reason ?? lockReason;
    }
  }

  return { score: cappedScore, submission: sub };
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
  syncExpiredRounds(): boolean {
    const state = loadState();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let changed = false;
    for (const round of state.rounds) {
      if (
        round.status === 'active' &&
        round.ends_at &&
        new Date(round.ends_at).getTime() <= nowMs
      ) {
        round.status = 'completed';
        round.closed_at = round.closed_at ?? round.ends_at;
        round.close_reason = round.close_reason ?? 'expired';
        round.remaining_seconds = 0;
        round.paused_at = null;
        changed = true;
      }

      if (round.status === 'active') {
        for (const sub of state.submissions) {
          if (
            sub.round_id === round.id &&
            sub.status === 'in_progress' &&
            sub.attempt_ends_at &&
            new Date(sub.attempt_ends_at).getTime() + 2000 <= nowMs
          ) {
            const team = state.teams.find((t) => t.id === sub.team_uuid);
            if (team) {
              gradeSubmissionInternal(state, team, round, nowIso);
              changed = true;
            }
          }
        }
      }

      if (
        round.status === 'completed' &&
        round.close_reason === 'expired' &&
        round.ends_at &&
        new Date(round.ends_at).getTime() + 5000 <= nowMs
      ) {
        for (const sub of state.submissions) {
          if (sub.round_id === round.id && sub.status === 'in_progress') {
            const team = state.teams.find((t) => t.id === sub.team_uuid);
            if (team) {
              gradeSubmissionInternal(state, team, round, nowIso);
              changed = true;
            }
          }
        }
      }
    }
    if (changed) {
      saveState(state);
    }
    return changed;
  },

  getRounds(): Round[] {
    this.syncExpiredRounds();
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
    const sorted = [...state.teams]
      .filter((t) => !t.is_disabled)
      .sort((a, b) => {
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
    const trimmedEmail = (payload.leaderEmail ?? '').trim().toLowerCase();
    if (state.teams.some((t) => t.team_name.toLowerCase() === trimmedName.toLowerCase())) {
      throw new Error(`Team name "${trimmedName}" is already registered.`);
    }
    if (trimmedEmail && state.teams.some((t) => t.leader_email.toLowerCase() === trimmedEmail)) {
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
      leader_name: (payload.leaderName ?? '').trim(),
      leader_email: (payload.leaderEmail ?? '').trim(),
      leader_phone: (payload.leaderPhone ?? '').trim(),
      members: (payload.members ?? [])
        .filter((m) => m.name.trim().length > 0)
        .slice(0, 1)
        .map((m) => ({
          name: m.name.trim(),
          email: (m.email ?? '').trim(),
          role: 'Member',
        })),
      round1_score: 0,
      round2_score: 0,
      manual_adjustment: 0,
      adjustment_note: '',
      violation_penalty: 0,
      is_disabled: false,
      disabled_at: null,
      disabled_reason: '',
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
    if (team.is_disabled) {
      throw new Error('Team access has been disabled by the administrator.');
    }
    localStorage.setItem(SESSION_KEY, team.id);
    return stripPrivateTeamFields(team);
  },

  getCurrentTeam(): Team | null {
    const id = localStorage.getItem(SESSION_KEY);
    if (!id) return null;
    const state = loadState();
    const found = state.teams.find((t) => t.id === id);
    if (!found) return null;
    return stripPrivateTeamFields(found);
  },

  logoutTeam() {
    localStorage.removeItem(SESSION_KEY);
  },

  getTeamSubmissions(teamUuid: string): RoundSubmission[] {
    return loadState().submissions.filter((s) => s.team_uuid === teamUuid);
  },

  getTeamViolations(teamUuid: string): TabViolation[] {
    return [...(loadState().violations ?? [])]
      .filter((v) => v.team_uuid === teamUuid)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  getRoundWorkspace(teamUuid: string, roundId: 1 | 2): RoundWorkspace {
    this.syncExpiredRounds();
    const state = loadState();
    const team = state.teams.find((t) => t.id === teamUuid);
    if (!team) throw new Error('Team profile not found.');
    if (team.is_disabled) {
      throw new Error('Team access has been disabled by the administrator.');
    }
    const round = state.rounds.find((r) => r.id === roundId);
    if (!round) throw new Error(`Round ${roundId} not found.`);

    let submission =
      state.submissions.find((s) => s.team_uuid === teamUuid && s.round_id === roundId) ?? null;

    const nowMs = Date.now();
    if (round.status === 'active' && !submission) {
      submission = {
        id: crypto.randomUUID(),
        team_uuid: teamUuid,
        round_id: roundId,
        started_at: new Date(nowMs).toISOString(),
        attempt_ends_at: new Date(nowMs + round.duration_minutes * 60 * 1000).toISOString(),
        remaining_seconds: round.duration_minutes * 60,
        submitted_at: null,
        status: 'in_progress',
        score: 0,
        violation_count: 0,
        penalty_applied: 0,
        is_locked: false,
        locked_reason: null,
      };
      state.submissions.push(submission);
      allocateTeamRoundQuestions(state, teamUuid, roundId);
      saveState(state);
    } else if (
      round.status === 'active' &&
      submission &&
      submission.status === 'in_progress' &&
      !submission.is_locked
    ) {
      let mutated = false;
      if (!submission.attempt_ends_at) {
        const remSec = submission.remaining_seconds ?? round.duration_minutes * 60;
        submission.attempt_ends_at = new Date(nowMs + remSec * 1000).toISOString();
        submission.paused_at = null;
        mutated = true;
      }
      const hadAlloc = (state.allocations ?? []).some(
        (a) => a.team_uuid === teamUuid && a.round_id === roundId
      );
      if (!hadAlloc) {
        allocateTeamRoundQuestions(state, teamUuid, roundId);
        mutated = true;
      }
      if (mutated) saveState(state);
    }

    const isUnlockedActive = round.status === 'active' && !submission?.is_locked;
    const isPausedAttempt = round.status === 'paused' && Boolean(submission);
    if (!(isUnlockedActive || isPausedAttempt || submission?.status === 'submitted')) {
      return { round, submission, questions: [], answers: {} };
    }

    const questions: QuestionPublic[] = getAllocatedQuestionsForAttempt(state, teamUuid, roundId).map(
      ({ question, order_index, options }) => ({
        ...stripAnswerKey(question),
        order_index,
        options,
      })
    );

    const answers: Record<string, string> = {};
    for (const ans of state.answers) {
      if (ans.team_uuid === teamUuid && ans.round_id === roundId) {
        answers[ans.question_id] = ans.answer_text;
      }
    }

    return { round, submission, questions, answers };
  },

  saveTeamAnswer(teamUuid: string, roundId: 1 | 2, questionId: string, answerText: string): string {
    this.syncExpiredRounds();
    const state = loadState();
    const team = state.teams.find((t) => t.id === teamUuid);
    if (!team) throw new Error('Team profile not found.');
    if (team.is_disabled) {
      throw new Error('Team access has been disabled by the administrator.');
    }
    const round = state.rounds.find((r) => r.id === roundId);
    if (!round) throw new Error(`Round ${roundId} not found.`);
    if (round.status === 'paused') {
      throw new Error(`Round ${roundId} is paused by the administrator.`);
    }
    if (round.status !== 'active' || round.close_reason === 'manual' || round.close_reason === 'ended') {
      throw new Error(`Round ${roundId} is closed and no longer accepting answers.`);
    }
    if (round.ends_at && Date.now() > new Date(round.ends_at).getTime() + 2000) {
      throw new Error(`Round ${roundId} time has expired.`);
    }
    const existingSub = state.submissions.find(
      (s) => s.team_uuid === teamUuid && s.round_id === roundId
    );
    if (existingSub?.is_locked) {
      throw new Error('Attempt is locked due to policy violations.');
    }
    if (existingSub?.status === 'submitted') {
      throw new Error(`Round ${roundId} has already been submitted.`);
    }
    if (
      existingSub?.attempt_ends_at &&
      Date.now() > new Date(existingSub.attempt_ends_at).getTime() + 2000
    ) {
      throw new Error(`Your attempt timer for Round ${roundId} has expired.`);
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
    this.syncExpiredRounds();
    const state = loadState();
    const team = state.teams.find((t) => t.id === teamUuid);
    const round = state.rounds.find((r) => r.id === roundId);
    if (!team || !round) throw new Error('Team or round not found.');
    if (team.is_disabled) {
      throw new Error('Team access has been disabled by the administrator.');
    }

    const existingSub = state.submissions.find((s) => s.team_uuid === teamUuid && s.round_id === roundId);
    if (existingSub?.status === 'submitted') {
      return {
        round_id: roundId,
        score: existingSub.score,
        total_score: team.total_score,
        submitted_at: existingSub.submitted_at!,
        already_submitted: true,
      };
    }

    if (existingSub?.is_locked) {
      throw new Error('Attempt is locked.');
    }

    if (round.status === 'paused') {
      throw new Error(`Round ${roundId} is paused. Wait for the administrator to resume.`);
    }

    if (round.close_reason === 'manual') {
      throw new Error(
        `Round ${roundId} has been closed by the administrator. Further submissions are blocked.`
      );
    }

    if (round.status !== 'active' && round.status !== 'completed') {
      throw new Error(`Round ${roundId} is not open for submission.`);
    }

    if (
      round.status === 'completed' &&
      (!round.ends_at || Date.now() > new Date(round.ends_at).getTime() + 15000)
    ) {
      throw new Error(`Round ${roundId} has ended and submissions are closed.`);
    }

    const now = new Date().toISOString();
    const { score } = gradeSubmissionInternal(state, team, round, now);
    saveState(state);
    return {
      round_id: roundId,
      score,
      total_score: team.total_score,
      submitted_at: now,
      already_submitted: false,
    };
  },

  recordTabViolation(
    teamUuid: string,
    roundId: 1 | 2,
    reason = 'Tab switch / window focus loss'
  ): RecordViolationResult {
    this.syncExpiredRounds();
    const state = loadState();
    const team = state.teams.find((t) => t.id === teamUuid);
    const round = state.rounds.find((r) => r.id === roundId);
    if (!team || !round || round.status !== 'active' || team.is_disabled) {
      return { recorded: false, reason: 'Round is not currently running.' };
    }

    let sub = state.submissions.find((s) => s.team_uuid === teamUuid && s.round_id === roundId);
    const nowIso = new Date().toISOString();
    if (!sub) {
      sub = {
        id: crypto.randomUUID(),
        team_uuid: teamUuid,
        round_id: roundId,
        started_at: nowIso,
        submitted_at: null,
        status: 'in_progress',
        score: 0,
        violation_count: 0,
        penalty_applied: 0,
        is_locked: false,
        locked_reason: null,
      };
      state.submissions.push(sub);
    }

    if (sub.is_locked || sub.status === 'submitted') {
      return {
        recorded: false,
        violation_count: sub.violation_count ?? 0,
        penalty_applied: sub.penalty_applied ?? 0,
        penalty_added: 0,
        is_locked: Boolean(sub.is_locked),
        locked_reason: sub.locked_reason ?? null,
        total_score: team.total_score,
      };
    }

    const nextCount = (sub.violation_count ?? 0) + 1;
    let penaltyAdded = 0;
    let nextPenalty = sub.penalty_applied ?? 0;
    let lockNow = false;
    let lockedReason = sub.locked_reason ?? null;

    if (nextCount === 2 && nextPenalty === 0) {
      penaltyAdded = 5;
      nextPenalty = 5;
    } else if (nextCount >= 3) {
      if (nextPenalty === 0) {
        penaltyAdded = 5;
        nextPenalty = 5;
      }
      lockNow = true;
      lockedReason = 'Attempt locked after 3 tab-switching violations';
    }

    sub.violation_count = nextCount;
    sub.penalty_applied = nextPenalty;
    sub.last_violation_at = nowIso;

    state.violations = state.violations ?? [];
    state.violations.unshift({
      id: crypto.randomUUID(),
      team_uuid: teamUuid,
      round_id: roundId,
      violation_number: nextCount,
      penalty_marks: penaltyAdded,
      reason,
      created_at: nowIso,
    });

    if (lockNow) {
      gradeSubmissionInternal(state, team, round, nowIso, lockedReason ?? undefined);
    } else {
      syncTeamScoresInternal(state, team);
    }

    saveState(state);
    return {
      recorded: true,
      violation_count: sub.violation_count,
      penalty_applied: sub.penalty_applied,
      penalty_added: penaltyAdded,
      is_locked: Boolean(sub.is_locked),
      locked_reason: sub.locked_reason ?? null,
      total_score: team.total_score,
    };
  },

  // ---------------- LOCAL ADMIN HELPERS (USED BY MULTI-SESSION TESTS & PREVIEW) ----------------
  adminStartRound(roundId: 1 | 2, durationMinutes?: number): Round {
    const state = loadState();
    const round = state.rounds.find((r) => r.id === roundId);
    if (!round) throw new Error(`Round ${roundId} not found.`);
    const now = Date.now();
    const effectiveDur = durationMinutes && durationMinutes >= 1 ? durationMinutes : round.duration_minutes;
    round.status = 'active';
    round.duration_minutes = effectiveDur;
    round.starts_at = new Date(now).toISOString();
    round.ends_at = null;
    round.paused_at = null;
    round.remaining_seconds = effectiveDur * 60;
    round.closed_at = null;
    round.close_reason = null;
    saveState(state);
    return round;
  },

  adminPauseRound(roundId: 1 | 2): Round {
    const state = loadState();
    const round = state.rounds.find((r) => r.id === roundId);
    if (!round) throw new Error(`Round ${roundId} not found.`);
    if (round.status !== 'active') return round;
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const rem = round.ends_at
      ? Math.max(0, Math.ceil((new Date(round.ends_at).getTime() - now) / 1000))
      : round.remaining_seconds ?? round.duration_minutes * 60;

    for (const sub of state.submissions) {
      if (sub.round_id === roundId && sub.status === 'in_progress') {
        sub.remaining_seconds = sub.attempt_ends_at
          ? Math.max(0, Math.ceil((new Date(sub.attempt_ends_at).getTime() - now) / 1000))
          : sub.remaining_seconds ?? round.duration_minutes * 60;
        sub.paused_at = nowIso;
        sub.attempt_ends_at = null;
      }
    }

    round.status = 'paused';
    round.paused_at = nowIso;
    round.remaining_seconds = rem;
    round.ends_at = null;
    round.closed_at = null;
    round.close_reason = null;
    saveState(state);
    return round;
  },

  adminResumeRound(roundId: 1 | 2): Round {
    const state = loadState();
    const round = state.rounds.find((r) => r.id === roundId);
    if (!round) throw new Error(`Round ${roundId} not found.`);
    if (round.status !== 'paused') return round;
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const rem = Math.max(1, round.remaining_seconds ?? round.duration_minutes * 60);

    for (const sub of state.submissions) {
      if (sub.round_id === roundId && sub.status === 'in_progress') {
        const subRem = Math.max(1, sub.remaining_seconds ?? round.duration_minutes * 60);
        sub.attempt_ends_at = new Date(now + subRem * 1000).toISOString();
        sub.paused_at = null;
      }
    }

    round.status = 'active';
    round.paused_at = null;
    round.starts_at = round.starts_at ?? nowIso;
    round.ends_at = null;
    round.remaining_seconds = rem;
    round.closed_at = null;
    round.close_reason = null;
    saveState(state);
    return round;
  },

  adminCloseRound(roundId: 1 | 2): Round {
    const state = loadState();
    const round = state.rounds.find((r) => r.id === roundId);
    if (!round) throw new Error(`Round ${roundId} not found.`);
    const nowIso = new Date().toISOString();
    round.status = 'completed';
    round.closed_at = nowIso;
    round.ends_at = nowIso;
    round.paused_at = null;
    round.remaining_seconds = 0;
    round.close_reason = 'manual';
    saveState(state);
    return round;
  },

  adminSetRoundStatus(
    roundId: 1 | 2,
    status: 'upcoming' | 'active' | 'completed',
    durationMinutes?: number
  ): Round {
    if (status === 'active') {
      return this.adminStartRound(roundId, durationMinutes);
    }
    if (status === 'completed') {
      return this.adminCloseRound(roundId);
    }
    const state = loadState();
    const round = state.rounds.find((r) => r.id === roundId);
    if (!round) throw new Error(`Round ${roundId} not found.`);
    round.status = 'upcoming';
    round.starts_at = null;
    round.ends_at = null;
    round.paused_at = null;
    round.remaining_seconds = null;
    round.closed_at = null;
    round.close_reason = null;
    saveState(state);
    return round;
  },

  adminEndRound(roundId: 1 | 2): AdminEndRoundResult {
    const state = loadState();
    const round = state.rounds.find((r) => r.id === roundId);
    if (!round) throw new Error(`Round ${roundId} not found.`);
    const nowIso = new Date().toISOString();
    round.status = 'completed';
    round.closed_at = nowIso;
    round.ends_at = nowIso;
    round.paused_at = null;
    round.remaining_seconds = 0;
    round.close_reason = 'ended';

    let autoSubmitted = 0;
    for (const ans of state.answers) {
      if (
        ans.round_id === roundId &&
        !state.submissions.some((s) => s.team_uuid === ans.team_uuid && s.round_id === roundId)
      ) {
        state.submissions.push({
          id: crypto.randomUUID(),
          team_uuid: ans.team_uuid,
          round_id: roundId,
          started_at: nowIso,
          submitted_at: null,
          status: 'in_progress',
          score: 0,
        });
      }
    }

    for (const sub of state.submissions) {
      if (sub.round_id === roundId && sub.status === 'in_progress') {
        const team = state.teams.find((t) => t.id === sub.team_uuid);
        if (team) {
          gradeSubmissionInternal(state, team, round, nowIso, 'Round ended by administrator');
          autoSubmitted += 1;
        }
      }
    }

    saveState(state);
    return { round, auto_submitted: autoSubmitted };
  },

  adminSetTeamDisabled(teamUuid: string, disabled: boolean, reason = ''): Team {
    const state = loadState();
    const team = state.teams.find((t) => t.id === teamUuid);
    if (!team) throw new Error('Team not found.');
    team.is_disabled = disabled;
    team.disabled_at = disabled ? new Date().toISOString() : null;
    team.disabled_reason = disabled ? reason || 'Disabled by administrator' : '';
    saveState(state);
    return stripPrivateTeamFields(team);
  },

  adminDeleteTeam(teamUuid: string): void {
    const state = loadState();
    state.teams = state.teams.filter((t) => t.id !== teamUuid);
    state.submissions = state.submissions.filter((s) => s.team_uuid !== teamUuid);
    state.answers = state.answers.filter((a) => a.team_uuid !== teamUuid);
    state.violations = (state.violations ?? []).filter((v) => v.team_uuid !== teamUuid);
    saveState(state);
  },

  adminOverrideViolation(
    teamUuid: string,
    roundId: 1 | 2,
    violationCount = 0,
    waivePenalty = true,
    unlock = true,
    note = ''
  ): AdminOverrideViolationResult {
    const state = loadState();
    const team = state.teams.find((t) => t.id === teamUuid);
    const round = state.rounds.find((r) => r.id === roundId);
    const sub = state.submissions.find((s) => s.team_uuid === teamUuid && s.round_id === roundId);
    if (!team || !round || !sub) {
      throw new Error(`No attempt record found for team in Round ${roundId}.`);
    }

    sub.violation_count = Math.max(0, violationCount);
    if (waivePenalty) sub.penalty_applied = 0;
    if (unlock) {
      const wasLocked = Boolean(sub.is_locked);
      sub.is_locked = false;
      sub.locked_reason = null;
      if (wasLocked && (round.status === 'active' || round.status === 'paused')) {
        sub.status = 'in_progress';
        sub.submitted_at = null;
      }
    }
    syncTeamScoresInternal(state, team);
    if (note.trim()) {
      team.adjustment_note = note.trim();
    }
    saveState(state);
    return { submission: sub, team: stripPrivateTeamFields(team) };
  },

  adminCreateAnnouncement(
    title: string,
    body: string,
    priority: Announcement['priority'],
    pinned: boolean
  ): Announcement {
    const state = loadState();
    const created: Announcement = {
      id: crypto.randomUUID(),
      title,
      body,
      priority,
      pinned,
      created_at: new Date().toISOString(),
    };
    state.announcements.unshift(created);
    saveState(state);
    return created;
  },

  adminGetSubmissions(): RoundSubmission[] {
    return loadState().submissions;
  },

  adminGetTeamAttemptReview(teamUuid: string, roundId: 1 | 2): AdminAttemptReview {
    const state = loadState();
    const team = state.teams.find((t) => t.id === teamUuid);
    const round = state.rounds.find((r) => r.id === roundId);
    if (!team || !round) throw new Error('Team or round not found.');

    const submission =
      state.submissions.find((s) => s.team_uuid === teamUuid && s.round_id === roundId) ?? null;

    const allocCount = (state.allocations ?? []).filter(
      (a) => a.team_uuid === teamUuid && a.round_id === roundId
    ).length;

    const allocated = getAllocatedQuestionsForAttempt(state, teamUuid, roundId);
    const items: AdminAttemptReviewItem[] = allocated.map(({ question: q, order_index, options }) => {
      const saved = state.answers.find((a) => a.team_uuid === teamUuid && a.question_id === q.id);
      const ansText = saved?.answer_text ?? '';
      const userVal =
        q.question_type === 'text' ? normalizeOutputAnswer(ansText) : ansText.trim();
      const expectedVal =
        q.question_type === 'text'
          ? normalizeOutputAnswer(q.correct_answer)
          : q.correct_answer.trim();
      const isCorrect =
        submission?.status === 'submitted'
          ? userVal.length > 0 &&
            (q.case_sensitive
              ? userVal === expectedVal
              : userVal.toLowerCase() === expectedVal.toLowerCase())
          : null;
      return {
        order_index,
        question_id: q.id,
        title: q.title,
        category: q.category,
        difficulty: q.difficulty,
        question_type: q.question_type,
        language: q.language,
        points: q.points,
        options,
        correct_answer: q.correct_answer,
        team_answer: ansText,
        is_correct: isCorrect,
        points_awarded: isCorrect ? q.points : 0,
      };
    });

    return {
      team: stripPrivateTeamFields(team),
      round,
      submission,
      allocated_count: allocCount,
      items,
    };
  },
};
