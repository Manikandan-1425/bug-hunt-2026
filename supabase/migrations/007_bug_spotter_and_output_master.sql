-- ============================================================================
-- BUG HUNT 2026 - Migration 007: Round 1 Bug Spotter (40) & Round 2 Output Master (100)
-- ============================================================================
-- 1. Updates competition architecture to 30 questions and 140 maximum marks
--    (Round 1 Bug Spotter: 20 MCQs x 2 = 40 marks, 30 min;
--     Round 2 Output Master: 10 multiline output prediction x 10 = 100 marks, 30 min;
--     All teams qualify for Round 2 — no elimination).
-- 2. Preserves all existing registered teams, submissions, answers, and rounds.
-- 3. Adds Round 2 output normalization (_normalize_output_answer) normalizing CRLF/LF
--    line endings and stripping trailing whitespace while preserving internal spaces,
--    capitalization, and line breaks.
-- 4. Idempotently inserts/updates all 30 questions (deterministic UUIDs + ON CONFLICT).
-- ============================================================================

-- 1. Update round score sum trigger to enforce 140-mark competition cap
CREATE OR REPLACE FUNCTION public.check_rounds_max_score_sum()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_other_max integer;
BEGIN
  SELECT COALESCE(SUM(max_score), 0) INTO v_other_max
  FROM public.rounds
  WHERE id <> NEW.id;

  IF v_other_max + NEW.max_score > 140 THEN
    RAISE EXCEPTION 'Combined maximum score across Round 1 and Round 2 cannot exceed 140 (currently % + % = %)',
      v_other_max, NEW.max_score, v_other_max + NEW.max_score;
  END IF;

  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 2. Non-destructively clamp existing scores/constraints to the 140-mark structure
UPDATE public.teams
SET
  round1_score = LEAST(40, GREATEST(0, round1_score)),
  round2_score = LEAST(100, GREATEST(0, round2_score)),
  manual_adjustment = GREATEST(-140, LEAST(140, manual_adjustment))
WHERE round1_score > 40
   OR round2_score > 100
   OR manual_adjustment < -140
   OR manual_adjustment > 140;

UPDATE public.round_submissions
SET score = LEAST(140, GREATEST(0, score))
WHERE score > 140 OR score < 0;

ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_round1_score_check;
ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_round2_score_check;
ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_manual_adjustment_check;

ALTER TABLE public.teams
  ADD CONSTRAINT teams_round1_score_check CHECK (round1_score >= 0 AND round1_score <= 140),
  ADD CONSTRAINT teams_round2_score_check CHECK (round2_score >= 0 AND round2_score <= 140),
  ADD CONSTRAINT teams_manual_adjustment_check CHECK (manual_adjustment >= -140 AND manual_adjustment <= 140);

ALTER TABLE public.teams DROP COLUMN IF EXISTS total_score;
ALTER TABLE public.teams
  ADD COLUMN total_score integer GENERATED ALWAYS AS (
    LEAST(140, GREATEST(0, round1_score + round2_score + manual_adjustment))
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_teams_total_score ON public.teams (total_score DESC, created_at ASC);

ALTER TABLE public.rounds DROP CONSTRAINT IF EXISTS rounds_max_score_check;
ALTER TABLE public.rounds
  ADD CONSTRAINT rounds_max_score_check CHECK (max_score > 0 AND max_score <= 140);

ALTER TABLE public.questions DROP CONSTRAINT IF EXISTS questions_points_check;
ALTER TABLE public.questions
  ADD CONSTRAINT questions_points_check CHECK (points > 0 AND points <= 140);

ALTER TABLE public.round_submissions DROP CONSTRAINT IF EXISTS round_submissions_score_check;
ALTER TABLE public.round_submissions
  ADD CONSTRAINT round_submissions_score_check CHECK (score >= 0 AND score <= 140);

-- 3. Update Round 1 (max 40 first so trigger sum stays <= 140), then Round 2 (max 100)
INSERT INTO public.rounds (id, title, subtitle, description, status, duration_minutes, max_score)
VALUES (
  1,
  'ROUND 1 – BUG SPOTTER',
  '20 MCQ Challenges • 2 Marks Each • 30 Minutes',
  'Identify syntax errors, off-by-one flaws, logic bugs, and security pitfalls across 20 MCQs (8 Easy, 8 Medium, 4 Hard). All teams qualify for Round 2.',
  'upcoming',
  30,
  40
)
ON CONFLICT (id) DO UPDATE SET
  title = EXCLUDED.title,
  subtitle = EXCLUDED.subtitle,
  description = EXCLUDED.description,
  duration_minutes = EXCLUDED.duration_minutes,
  max_score = EXCLUDED.max_score,
  ends_at = CASE
    WHEN public.rounds.status = 'active' AND public.rounds.starts_at IS NOT NULL
      THEN public.rounds.starts_at + make_interval(mins => EXCLUDED.duration_minutes)
    ELSE public.rounds.ends_at
  END,
  updated_at = now();

INSERT INTO public.rounds (id, title, subtitle, description, status, duration_minutes, max_score)
VALUES (
  2,
  'ROUND 2 – OUTPUT MASTER',
  '10 Output Prediction Problems • 10 Marks Each • 30 Minutes',
  'Predict the exact multiline console output for 10 code challenges (3 Easy, 4 Medium, 3 Hard). All teams qualify with no elimination.',
  'upcoming',
  30,
  100
)
ON CONFLICT (id) DO UPDATE SET
  title = EXCLUDED.title,
  subtitle = EXCLUDED.subtitle,
  description = EXCLUDED.description,
  duration_minutes = EXCLUDED.duration_minutes,
  max_score = EXCLUDED.max_score,
  ends_at = CASE
    WHEN public.rounds.status = 'active' AND public.rounds.starts_at IS NOT NULL
      THEN public.rounds.starts_at + make_interval(mins => EXCLUDED.duration_minutes)
    ELSE public.rounds.ends_at
  END,
  updated_at = now();

-- 4. Multiline output normalization helper:
--    - Normalizes Windows (\r\n) and legacy Mac (\r) line endings to \n
--    - Strips trailing spaces/tabs per line and trailing blank lines/spaces at EOF
--    - Preserves leading indentation, meaningful internal spaces, line breaks, and capitalization
CREATE OR REPLACE FUNCTION public._normalize_output_answer(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT regexp_replace(
    regexp_replace(
      replace(replace(COALESCE(p_text, ''), E'\r\n', E'\n'), E'\r', E'\n'),
      E'[ \\t]+$',
      '',
      'ng'
    ),
    E'[ \\t\\n]+$',
    '',
    'g'
  );
$$;

-- 5. Server-side grading updated for normalized multiline output + 140 cap
CREATE OR REPLACE FUNCTION public._grade_team_round(
  p_team_uuid uuid,
  p_round_id integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_round_max integer;
  v_raw_score integer := 0;
  v_capped_score integer := 0;
  v_other_score integer := 0;
  v_q record;
  v_ans text;
  v_norm_user text;
  v_norm_expected text;
  v_correct boolean;
  v_pts integer;
BEGIN
  IF current_setting('bughunt.trusted_grading', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Forbidden: _grade_team_round can only be executed by trusted server-side functions.';
  END IF;

  SELECT max_score INTO v_round_max FROM public.rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Round % not found.', p_round_id;
  END IF;

  FOR v_q IN
    SELECT id, question_type, correct_answer, case_sensitive, points
    FROM public.questions
    WHERE round_id = p_round_id
  LOOP
    SELECT answer_text INTO v_ans
    FROM public.team_answers
    WHERE team_uuid = p_team_uuid AND question_id = v_q.id;

    IF v_q.question_type = 'text' THEN
      v_norm_user := public._normalize_output_answer(v_ans);
      v_norm_expected := public._normalize_output_answer(v_q.correct_answer);
      IF v_norm_user = '' THEN
        v_correct := false;
      ELSIF v_q.case_sensitive THEN
        v_correct := (v_norm_user = v_norm_expected);
      ELSE
        v_correct := (lower(v_norm_user) = lower(v_norm_expected));
      END IF;
    ELSE
      v_norm_user := COALESCE(trim(v_ans), '');
      v_norm_expected := COALESCE(trim(v_q.correct_answer), '');
      IF v_norm_user = '' THEN
        v_correct := false;
      ELSIF v_q.case_sensitive THEN
        v_correct := (v_norm_user = v_norm_expected);
      ELSE
        v_correct := (lower(v_norm_user) = lower(v_norm_expected));
      END IF;
    END IF;

    v_pts := CASE WHEN v_correct THEN v_q.points ELSE 0 END;
    v_raw_score := v_raw_score + v_pts;

    UPDATE public.team_answers
    SET is_correct = v_correct, points_awarded = v_pts
    WHERE team_uuid = p_team_uuid AND question_id = v_q.id;
  END LOOP;

  IF p_round_id = 1 THEN
    SELECT round2_score INTO v_other_score FROM public.teams WHERE id = p_team_uuid;
  ELSE
    SELECT round1_score INTO v_other_score FROM public.teams WHERE id = p_team_uuid;
  END IF;

  v_capped_score := LEAST(v_round_max, v_raw_score, GREATEST(0, 140 - COALESCE(v_other_score, 0)));

  IF p_round_id = 1 THEN
    UPDATE public.teams
    SET round1_score = v_capped_score, updated_at = now()
    WHERE id = p_team_uuid;
  ELSE
    UPDATE public.teams
    SET round2_score = v_capped_score, updated_at = now()
    WHERE id = p_team_uuid;
  END IF;

  UPDATE public.round_submissions
  SET score = v_capped_score
  WHERE team_uuid = p_team_uuid AND round_id = p_round_id;

  RETURN v_capped_score;
END;
$$;

-- 6. Admin score update RPC capped at 140 overall and round defaults (40 / 100)
CREATE OR REPLACE FUNCTION public.admin_update_team_scores(
  p_team_uuid uuid,
  p_round1_score integer,
  p_round2_score integer,
  p_manual_adjustment integer,
  p_adjustment_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_r1_max integer;
  v_r2_max integer;
  v_updated public.teams;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  SELECT COALESCE((SELECT max_score FROM public.rounds WHERE id = 1), 40) INTO v_r1_max;
  SELECT COALESCE((SELECT max_score FROM public.rounds WHERE id = 2), 100) INTO v_r2_max;

  UPDATE public.teams
  SET
    round1_score = GREATEST(0, LEAST(v_r1_max, p_round1_score)),
    round2_score = GREATEST(0, LEAST(v_r2_max, p_round2_score)),
    manual_adjustment = GREATEST(-140, LEAST(140, p_manual_adjustment)),
    adjustment_note = COALESCE(p_adjustment_note, ''),
    updated_at = now()
  WHERE id = p_team_uuid
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team not found.';
  END IF;

  RETURN to_jsonb(v_updated) - 'auth_email' - 'user_id';
END;
$$;

-- Refresh leaderboard function after total_score column update
CREATE OR REPLACE FUNCTION public.get_public_leaderboard()
RETURNS TABLE (
  rank bigint,
  team_name text,
  college_name text,
  round1_score integer,
  round2_score integer,
  total_score integer,
  last_submission timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH sub_times AS (
    SELECT
      team_uuid,
      MAX(submitted_at) AS last_sub
    FROM public.round_submissions
    WHERE status = 'submitted'
    GROUP BY team_uuid
  )
  SELECT
    ROW_NUMBER() OVER (
      ORDER BY
        t.total_score DESC,
        COALESCE(s.last_sub, t.created_at) ASC,
        t.created_at ASC
    ) AS rank,
    t.team_name,
    t.college_name,
    t.round1_score,
    t.round2_score,
    t.total_score,
    s.last_sub AS last_submission
  FROM public.teams t
  LEFT JOIN sub_times s ON s.team_uuid = t.id
  ORDER BY rank ASC;
$$;

-- Strict function grants
REVOKE ALL ON FUNCTION public.check_rounds_max_score_sum() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._normalize_output_answer(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._grade_team_round(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_update_team_scores(uuid, integer, integer, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_leaderboard() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_update_team_scores(uuid, integer, integer, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_leaderboard() TO anon, authenticated;

-- 7. Idempotently insert/update all 30 competition questions
--    ROUND 1 – BUG SPOTTER: 20 MCQ questions (8 Easy, 8 Medium, 4 Hard) x 2 marks = 40 marks
--    ROUND 2 – OUTPUT MASTER: 10 Output questions (3 Easy, 4 Medium, 3 Hard) x 10 marks = 100 marks
INSERT INTO public.questions (
  id, round_id, order_index, title, category, difficulty, question_type,
  prompt, code_snippet, language, options, correct_answer, case_sensitive, points
)
VALUES
  -- ======================= ROUND 1: EASY (8 x 2 = 16 pts) =======================
  (
    '11111111-2026-4001-8001-000000000001'::uuid,
    1, 1,
    'Off-by-One Loop Bound',
    'Memory & Loops',
    'easy',
    'mcq',
    'Which change fixes the out-of-bounds array read in this C function?',
    E'int sum(int arr[], int n) {\n    int total = 0;\n    for (int i = 0; i <= n; i++) {\n        total += arr[i];\n    }\n    return total;\n}',
    'c',
    '["Change i <= n to i < n", "Change int total = 0; to int total = 1;", "Change int i = 0 to int i = 1", "Change arr[i] to arr[i - 1]"]'::jsonb,
    'Change i <= n to i < n',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000002'::uuid,
    1, 2,
    'Assignment in Condition',
    'Syntax & Operators',
    'easy',
    'mcq',
    'Why does this Python function fail with a SyntaxError?',
    E'def is_admin(role):\n    if role = "admin":\n        return True\n    return False',
    'python',
    '["Line 2 uses assignment (=) instead of equality comparison (==)", "Line 1 is missing a return type annotation", "Line 3 uses True instead of true", "Line 4 must be inside an else block"]'::jsonb,
    'Line 2 uses assignment (=) instead of equality comparison (==)',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000003'::uuid,
    1, 3,
    'Premature Loop Return',
    'Control Flow',
    'easy',
    'mcq',
    'What bug breaks containsNegative([3, -1, 5])?',
    E'function containsNegative(nums) {\n  for (let i = 0; i < nums.length; i++) {\n    if (nums[i] < 0) return true;\n    else return false;\n  }\n  return false;\n}',
    'javascript',
    '["The else branch exits on the first iteration before checking later elements", "nums.length skips index 0 in JavaScript", "i++ increments i before the condition is evaluated", "Comparisons with 0 always coerce to strings"]'::jsonb,
    'The else branch exits on the first iteration before checking later elements',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000004'::uuid,
    1, 4,
    'Java String Identity Check',
    'Object Comparison',
    'easy',
    'mcq',
    'Why can checkPin("2026") return false in Java?',
    E'boolean checkPin(String input) {\n    String expected = new String("2026");\n    return input == expected;\n}',
    'java',
    '["== compares object references rather than string contents; .equals() should be used", "String objects cannot store numeric characters in Java", "The method must return Boolean instead of boolean", "new String(\"2026\") automatically appends a newline"]'::jsonb,
    '== compares object references rather than string contents; .equals() should be used',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000005'::uuid,
    1, 5,
    'Missing Switch Break',
    'Control Flow',
    'easy',
    'mcq',
    'What causes fee(1) to incorrectly return 200?',
    E'int fee(int tier) {\n    int amount = 0;\n    switch (tier) {\n        case 1: amount = 100;\n        case 2: amount = 200; break;\n        default: amount = 50;\n    }\n    return amount;\n}',
    'c',
    '["case 1 is missing a break statement, causing fall-through into case 2", "default must appear before case 1", "switch statements in C do not support int variables", "amount is re-declared inside case 2"]'::jsonb,
    'case 1 is missing a break statement, causing fall-through into case 2',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000006'::uuid,
    1, 6,
    'Mutating List During Iteration',
    'Data Structures',
    'easy',
    'mcq',
    'Why does evens end up as [4] instead of []?',
    E'evens = [2, 4, 6]\nfor x in evens:\n    evens.remove(x)\nprint(evens)',
    'python',
    '["Removing items while iterating shifts indices forward, skipping elements", "remove() deletes by index rather than by value in Python", "for loops iterate in reverse order by default", "Lists in Python are immutable inside loops"]'::jsonb,
    'Removing items while iterating shifts indices forward, skipping elements',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000007'::uuid,
    1, 7,
    'SQL NULL Equality Pitfall',
    'SQL Debugging',
    'easy',
    'mcq',
    'Why does this SQL query always return zero rows even when deleted_at contains NULL values?',
    E'SELECT team_name\nFROM teams\nWHERE deleted_at = NULL;',
    'sql',
    '["In SQL, = NULL evaluates to UNKNOWN; IS NULL must be used", "WHERE clauses cannot filter timestamp columns", "NULL must be wrapped in quotes like ''NULL''", "SELECT DISTINCT is required before checking NULL"]'::jsonb,
    'In SQL, = NULL evaluates to UNKNOWN; IS NULL must be used',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000008'::uuid,
    1, 8,
    'Missing Recursion Base Case',
    'Recursion',
    'easy',
    'mcq',
    'What runtime error occurs when calling countdown(5)?',
    E'int countdown(int n) {\n    return countdown(n - 1);\n}',
    'cpp',
    '["Stack overflow due to infinite recursion without a base case", "Integer division by zero", "Compile-time type mismatch on n - 1", "Null pointer dereference on return"]'::jsonb,
    'Stack overflow due to infinite recursion without a base case',
    false,
    2
  ),

  -- ======================= ROUND 1: MEDIUM (8 x 2 = 16 pts) =======================
  (
    '11111111-2026-4001-8001-000000000009'::uuid,
    1, 9,
    'Mutable Default Argument',
    'Logic Flaw',
    'medium',
    'mcq',
    'What bug occurs when append_item("a") and then append_item("b") are called without passing target?',
    E'def append_item(val, target=[]):\n    target.append(val)\n    return target',
    'python',
    '["The default list is created once at definition time and shared across calls, returning [\"a\", \"b\"]", "Python throws a NameError on the second call", "target is reset to None after the first return", "append() overwrites index 0 when target is defaulted"]'::jsonb,
    'The default list is created once at definition time and shared across calls, returning ["a", "b"]',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000010'::uuid,
    1, 10,
    'Lexicographical Numeric Sort',
    'Standard Library Bug',
    'medium',
    'mcq',
    'What causes scores.sort() to produce [10, 100, 2, 40] instead of ascending numeric order?',
    E'const scores = [10, 2, 100, 40];\nscores.sort();',
    'javascript',
    '["Array.prototype.sort() converts elements to UTF-16 strings without a comparator function", "JavaScript arrays sort descending unless reverse() is called", "sort() only sorts odd-indexed elements without a callback", "100 overflows 8-bit array slots"]'::jsonb,
    'Array.prototype.sort() converts elements to UTF-16 strings without a comparator function',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000011'::uuid,
    1, 11,
    'Dangling Stack Pointer',
    'Memory Safety',
    'medium',
    'mcq',
    'What memory defect does get_banner() introduce?',
    E'char *get_banner(void) {\n    char buf[16] = "BUGHUNT26";\n    return buf;\n}',
    'c',
    '["Returning the address of a stack-allocated array creates a dangling pointer after return", "char buf[16] is too small to store \"BUGHUNT26\" and its null terminator", "String literals cannot initialize char arrays in C", "void parameter lists forbid return statements"]'::jsonb,
    'Returning the address of a stack-allocated array creates a dangling pointer after return',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000012'::uuid,
    1, 12,
    'Timing-Unsafe Secret Compare',
    'Security Audit',
    'medium',
    'mcq',
    'Which security vulnerability affects verifySignature when comparing HMAC digests?',
    E'function verifySignature(provided, expected) {\n  return provided === expected;\n}',
    'javascript',
    '["Timing side-channel leak because === returns early on the first mismatched byte", "Type coercion allows arrays to match hexadecimal strings", "Strict equality mutates the expected buffer in memory", "=== is vulnerable to SQL injection"]'::jsonb,
    'Timing side-channel leak because === returns early on the first mismatched byte',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000013'::uuid,
    1, 13,
    'Interpolated SQL Query',
    'Security Audit',
    'medium',
    'mcq',
    'Which bug allows an attacker to manipulate the SQL query structure?',
    E'const query = `SELECT * FROM teams WHERE team_id = \x27${req.body.teamId}\x27`;\nawait db.query(query);',
    'javascript',
    '["Unsanitized string interpolation lets input inject SQL syntax; parameterized queries ($1) are required", "Single quotes inside backticks disable WHERE filtering", "await cannot precede db.query in an async handler", "SELECT * fails when used with uppercase team IDs"]'::jsonb,
    'Unsanitized string interpolation lets input inject SQL syntax; parameterized queries ($1) are required',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000014'::uuid,
    1, 14,
    'Integer Division Truncation',
    'Numeric Arithmetic',
    'medium',
    'mcq',
    'Why does percent(3, 4) return 0.0 instead of 75.0?',
    E'double percent(int part, int whole) {\n    double ratio = part / whole;\n    return ratio * 100.0;\n}',
    'c',
    '["part / whole performs integer division and truncates to 0 before conversion to double", "100.0 overflows the double return register", "ratio must be declared static to preserve decimals", "double cannot multiply integer values in C"]'::jsonb,
    'part / whole performs integer division and truncates to 0 before conversion to double',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000015'::uuid,
    1, 15,
    'Unawaited Async forEach',
    'Async & Concurrency',
    'medium',
    'mcq',
    'Why does saveAll return "done" before all persist(item) promises finish?',
    E'async function saveAll(items) {\n  items.forEach(async (item) => {\n    await persist(item);\n  });\n  return \x27done\x27;\n}',
    'javascript',
    '["Array.prototype.forEach ignores returned promises and does not await async callbacks", "async arrow functions cannot contain await expressions", "forEach executes items sequentially in reverse order", "persist(item) is cancelled automatically when a function returns a string"]'::jsonb,
    'Array.prototype.forEach ignores returned promises and does not await async callbacks',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000016'::uuid,
    1, 16,
    'Recursive Merge Prototype Pollution',
    'Security Audit',
    'medium',
    'mcq',
    'Which flaw allows an attacker-controlled JSON object to modify Object.prototype?',
    E'function merge(dst, src) {\n  for (const key in src) {\n    if (typeof src[key] === \x27object\x27 && src[key] !== null) {\n      dst[key] = dst[key] || {};\n      merge(dst[key], src[key]);\n    } else {\n      dst[key] = src[key];\n    }\n  }\n}',
    'javascript',
    '["Failing to block dangerous keys like __proto__, constructor, and prototype during deep copy", "Using for...in instead of Object.values on src", "Checking src[key] !== null before typeof", "Recursively calling merge without a try/catch block"]'::jsonb,
    'Failing to block dangerous keys like __proto__, constructor, and prototype during deep copy',
    false,
    2
  ),

  -- ======================= ROUND 1: HARD (4 x 2 = 8 pts) =======================
  (
    '11111111-2026-4001-8001-000000000017'::uuid,
    1, 17,
    'Non-Atomic Balance Race (TOCTOU)',
    'Concurrency & Security',
    'hard',
    'mcq',
    'How can two simultaneous requests exploit redeemVoucher to double-spend the balance?',
    E'async function redeemVoucher(userId, amount) {\n  const row = await db.query(\x27SELECT balance FROM wallets WHERE id = $1\x27, [userId]);\n  if (row.balance >= amount) {\n    await db.query(\x27UPDATE wallets SET balance = balance - $1 WHERE id = $2\x27, [amount, userId]);\n  }\n}',
    'javascript',
    '["Both requests read the initial balance before either executes UPDATE, causing a TOCTOU race condition", "Parameterized $1 placeholders are evaluated asynchronously on the client", "SELECT queries implicitly lock the entire wallets table in autocommit mode", "UPDATE statements fail silently when balance reaches 0"]'::jsonb,
    'Both requests read the initial balance before either executes UPDATE, causing a TOCTOU race condition',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000018'::uuid,
    1, 18,
    'JWT Algorithm Confusion',
    'Authentication Security',
    'hard',
    'mcq',
    'Why is omitting algorithms: ["RS256"] dangerous when verifying asymmetric JWTs?',
    E'function verifyJwt(token, rsaPublicKey) {\n  return jwt.verify(token, rsaPublicKey);\n}',
    'javascript',
    '["An attacker can set header alg to HS256 and sign the token using the known rsaPublicKey as an HMAC secret", "Omitting algorithms automatically caches decoded payloads in global memory", "jwt.verify switches to AES encryption without a private key", "The RS256 public key reveals the server TLS session ticket"]'::jsonb,
    'An attacker can set header alg to HS256 and sign the token using the known rsaPublicKey as an HMAC secret',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000019'::uuid,
    1, 19,
    'Allocation Width Truncation',
    'Memory & Arithmetic',
    'hard',
    'mcq',
    'What happens on 64-bit systems if count = 0x10000001 and elem_size = 16?',
    E'void *alloc_records(size_t count, size_t elem_size) {\n    unsigned int total = (unsigned int)(count * elem_size);\n    return malloc(total);\n}',
    'c',
    '["Casting to 32-bit unsigned int wraps total to a tiny allocation (16 bytes), causing a heap buffer overflow on write", "malloc rounds total up to the next power of 2 safely", "count * elem_size throws a hardware divide-by-zero trap", "malloc always returns NULL whenever the size exceeds 4 GB"]'::jsonb,
    'Casting to 32-bit unsigned int wraps total to a tiny allocation (16 bytes), causing a heap buffer overflow on write',
    false,
    2
  ),
  (
    '11111111-2026-4001-8001-000000000020'::uuid,
    1, 20,
    'Path Prefix Traversal Bypass',
    'Filesystem Security',
    'hard',
    'mcq',
    'Which crafted userFile input bypasses this startsWith check to escape /var/app/uploads?',
    E'const target = path.resolve(\x27/var/app/uploads\x27, userFile);\nif (!target.startsWith(\x27/var/app/uploads\x27)) {\n  throw new Error(\x27Forbidden\x27);\n}',
    'javascript',
    '["../uploads_secret/keys.txt passes because /var/app/uploads_secret/keys.txt starts with /var/app/uploads", "./logo.png fails because single dots resolve to root /", "uploads\\\\file.txt passes because resolve ignores forward slashes", "An empty string resolves directly to /etc/passwd"]'::jsonb,
    '../uploads_secret/keys.txt passes because /var/app/uploads_secret/keys.txt starts with /var/app/uploads',
    false,
    2
  ),

  -- ======================= ROUND 2: EASY (3 x 10 = 30 pts) =======================
  (
    '22222222-2026-4002-8002-000000000001'::uuid,
    2, 1,
    'Parity Branch Trace',
    'Output Prediction',
    'easy',
    'text',
    'Predict the exact multiline output printed to stdout by this Python snippet.',
    E'for i in range(1, 5):\n    if i % 2 == 0:\n        print(f"E:{i * 2}")\n    else:\n        print(f"O:{i}")',
    'python',
    NULL,
    E'O:1\nE:4\nO:3\nE:8',
    true,
    10
  ),
  (
    '22222222-2026-4002-8002-000000000002'::uuid,
    2, 2,
    'Array Slice & Reverse Join',
    'Output Prediction',
    'easy',
    'text',
    'Predict the exact multiline console output produced by this JavaScript code.',
    E'const tags = [\x27alpha\x27, \x27beta\x27, \x27gamma\x27, \x27delta\x27];\nconst picked = tags.slice(1, 3);\nconsole.log(picked.join(\x27-\x27));\nconsole.log(tags.length);\nconsole.log(picked.reverse().join(\x27 | \x27));',
    'javascript',
    NULL,
    E'beta-gamma\n4\ngamma | beta',
    true,
    10
  ),
  (
    '22222222-2026-4002-8002-000000000003'::uuid,
    2, 3,
    'Pointer Arithmetic Trace',
    'Output Prediction',
    'easy',
    'text',
    'Predict the exact multiline output printed by this C program.',
    E'#include <stdio.h>\nint main(void) {\n    int a = 5, b = 9;\n    int *p = &a;\n    *p += b;\n    b = *p - b;\n    printf("a=%d\\n", a);\n    printf("b=%d\\n", b);\n    return 0;\n}',
    'c',
    NULL,
    E'a=14\nb=5',
    true,
    10
  ),

  -- ======================= ROUND 2: MEDIUM (4 x 10 = 40 pts) =======================
  (
    '22222222-2026-4002-8002-000000000004'::uuid,
    2, 4,
    'List Alias vs Shallow Copy',
    'Output Prediction',
    'medium',
    'text',
    'Predict the exact multiline stdout printed by this Python reference/copy example.',
    E'a = [10, 20, 30]\nb = a\nc = a[:]\nb[1] = 99\nc.append(40)\nprint(a)\nprint(b)\nprint(c)',
    'python',
    NULL,
    E'[10, 99, 30]\n[10, 99, 30]\n[10, 20, 30, 40]',
    true,
    10
  ),
  (
    '22222222-2026-4002-8002-000000000005'::uuid,
    2, 5,
    'Event Loop Scheduling Order',
    'Output Prediction',
    'medium',
    'text',
    'Predict the exact execution order printed to the JavaScript console.',
    E'console.log(\x27Start\x27);\nsetTimeout(() => console.log(\x27Timer\x27), 0);\nPromise.resolve().then(() => console.log(\x27Promise\x27));\nconsole.log(\x27End\x27);',
    'javascript',
    NULL,
    E'Start\nEnd\nPromise\nTimer',
    true,
    10
  ),
  (
    '22222222-2026-4002-8002-000000000006'::uuid,
    2, 6,
    'Sorted Log Frequency Table',
    'Output Prediction',
    'medium',
    'text',
    'Predict the exact multiline stdout printed by this Python log aggregator.',
    E'logs = ["WARN", "INFO", "WARN", "ERR", "INFO", "WARN"]\ncounts = {}\nfor lvl in logs:\n    counts[lvl] = counts.get(lvl, 0) + 1\nfor k in sorted(counts):\n    print(f"{k}={counts[k]}")',
    'python',
    NULL,
    E'ERR=1\nINFO=2\nWARN=3',
    true,
    10
  ),
  (
    '22222222-2026-4002-8002-000000000007'::uuid,
    2, 7,
    'Independent Closure Counters',
    'Output Prediction',
    'medium',
    'text',
    'Predict the exact multiline console output produced by these two closure instances.',
    E'function makeCounter(start) {\n  let n = start;\n  return () => ++n;\n}\nconst c1 = makeCounter(10);\nconst c2 = makeCounter(20);\nconsole.log(c1());\nconsole.log(c1());\nconsole.log(c2());',
    'javascript',
    NULL,
    E'11\n12\n21',
    true,
    10
  ),

  -- ======================= ROUND 2: HARD (3 x 10 = 30 pts) =======================
  (
    '22222222-2026-4002-8002-000000000008'::uuid,
    2, 8,
    'Async Await & Microtask Interleaving',
    'Output Prediction',
    'hard',
    'text',
    'Predict the exact multiline console output of this async JavaScript execution trace.',
    E'async function probe() {\n  console.log(\x27P1\x27);\n  await Promise.resolve();\n  console.log(\x27P2\x27);\n}\nconsole.log(\x27M1\x27);\nprobe();\nPromise.resolve().then(() => console.log(\x27T1\x27));\nconsole.log(\x27M2\x27);',
    'javascript',
    NULL,
    E'M1\nP1\nM2\nP2\nT1',
    true,
    10
  ),
  (
    '22222222-2026-4002-8002-000000000009'::uuid,
    2, 9,
    'Recursive Call Stack Unwinding',
    'Output Prediction',
    'hard',
    'text',
    'Predict the exact multiline output generated as fold(3) descends and unwinds.',
    E'def fold(n):\n    if n <= 1:\n        print(f"base:{n}")\n        return n\n    print(f"pre:{n}")\n    res = n + fold(n - 1)\n    print(f"post:{n}->{res}")\n    return res\n\nprint(f"final:{fold(3)}")',
    'python',
    NULL,
    E'pre:3\npre:2\nbase:1\npost:2->3\npost:3->6\nfinal:6',
    true,
    10
  ),
  (
    '22222222-2026-4002-8002-000000000010'::uuid,
    2, 10,
    'Static Accumulator & Bitwise XOR',
    'Output Prediction',
    'hard',
    'text',
    'Predict the exact multiline output printed by this C function with a static accumulator.',
    E'#include <stdio.h>\nint step(int x) {\n    static int acc = 1;\n    acc = (acc << 1) ^ x;\n    return acc;\n}\nint main(void) {\n    for (int i = 1; i <= 3; i++) {\n        printf("step%d=%d\\n", i, step(i));\n    }\n    return 0;\n}',
    'c',
    NULL,
    E'step1=3\nstep2=4\nstep3=11',
    true,
    10
  )
ON CONFLICT (id) DO UPDATE SET
  round_id = EXCLUDED.round_id,
  order_index = EXCLUDED.order_index,
  title = EXCLUDED.title,
  category = EXCLUDED.category,
  difficulty = EXCLUDED.difficulty,
  question_type = EXCLUDED.question_type,
  prompt = EXCLUDED.prompt,
  code_snippet = EXCLUDED.code_snippet,
  language = EXCLUDED.language,
  options = EXCLUDED.options,
  correct_answer = EXCLUDED.correct_answer,
  case_sensitive = EXCLUDED.case_sensitive,
  points = EXCLUDED.points,
  updated_at = now();
