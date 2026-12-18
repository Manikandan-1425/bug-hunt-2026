-- ============================================================================
-- BUG HUNT 2026 - Sample Competition Questions & Announcements Seed
-- Round 1 Total = 60 pts | Round 2 Total = 90 pts | Grand Total = 150 pts
-- ============================================================================

-- Clear existing seed questions if re-running intentionally:
-- DELETE FROM public.questions;

INSERT INTO public.questions (round_id, order_index, title, category, difficulty, question_type, prompt, code_snippet, language, options, correct_answer, case_sensitive, points)
VALUES
  -- ROUND 1 (6 questions x 10 pts = 60 pts)
  (
    1, 1,
    'Off-by-One Buffer Bounds',
    'Code Debugging',
    'easy',
    'mcq',
    'Which line introduces an out-of-bounds memory read in this C utility function?',
    E'1: int sum_array(const int *arr, size_t len) {\n2:   int total = 0;\n3:   for (size_t i = 0; i <= len; i++) {\n4:     total += arr[i];\n5:   }\n6:   return total;\n7: }',
    'c',
    '["Line 2: total = 0", "Line 3: i <= len", "Line 4: total += arr[i]", "Line 6: return total"]'::jsonb,
    'Line 3: i <= len',
    false,
    10
  ),
  (
    1, 2,
    'Async Closure Trap',
    'Output Forensics',
    'easy',
    'mcq',
    'What is printed to the console when this JavaScript snippet finishes executing?',
    E'for (var i = 0; i < 3; i++) {\n  setTimeout(() => console.log(i), 10);\n}',
    'javascript',
    '["0 1 2", "3 3 3", "0 0 0", "undefined undefined undefined"]'::jsonb,
    '3 3 3',
    false,
    10
  ),
  (
    1, 3,
    'Mutable Default Argument',
    'Logic Flaw',
    'medium',
    'mcq',
    'Given the Python function below, what does the second call print?',
    E'def add_token(token, bucket=[]):\n    bucket.append(token)\n    return len(bucket)\n\nprint(add_token("A"))\nprint(add_token("B"))',
    'python',
    '["1", "2", "0", "TypeError"]'::jsonb,
    '2',
    false,
    10
  ),
  (
    1, 4,
    'Timing-Unsafe Token Comparison',
    'Security Audit',
    'medium',
    'mcq',
    'Why is comparing HMAC signatures using `===` in Node.js flagged during a security audit?',
    E'function verifySig(expected, received) {\n  return expected === received;\n}',
    'javascript',
    '["It allows prototype pollution", "It leaks matching prefix length via timing side-channel", "It converts buffers to UTF-16", "It throws on hex strings"]'::jsonb,
    'It leaks matching prefix length via timing side-channel',
    false,
    10
  ),
  (
    1, 5,
    'Integer Overflow in Allocation',
    'Code Debugging',
    'medium',
    'text',
    'Enter the exact function name in Node.js crypto module that should replace `===` for constant-time comparison of two Buffers.',
    E'const crypto = require("crypto");\n// Replace a === b with crypto.<???>(bufA, bufB)',
    'javascript',
    null,
    'timingSafeEqual',
    true,
    10
  ),
  (
    1, 6,
    'SQL Parameterization Check',
    'Security Audit',
    'easy',
    'mcq',
    'Which query construction is vulnerable to SQL injection?',
    E'A) db.query("SELECT * FROM users WHERE id = $1", [id])\nB) db.query(`SELECT * FROM users WHERE id = ${id}`)\nC) db.query("SELECT * FROM users WHERE id = ?", [id])\nD) knex("users").where({ id })',
    'sql',
    '["Option A", "Option B", "Option C", "Option D"]'::jsonb,
    'Option B',
    false,
    10
  ),

  -- ROUND 2 (6 questions x 15 pts = 90 pts -> 60 + 90 = 150 total)
  (
    2, 1,
    'JWT Algorithm Confusion',
    'Vulnerability Hunting',
    'hard',
    'mcq',
    'An API verifies JWTs with `jwt.verify(token, publicKey)` without passing `algorithms: ["RS256"]`. How can an attacker forge a valid token?',
    E'// Server code\nconst payload = jwt.verify(req.token, RSA_PUBLIC_KEY);',
    'javascript',
    '["Sign with HS256 using the public RSA key as the HMAC secret", "Set exp to -1 in the payload", "Encode the header in UTF-8", "Use a 128-bit nonce in jti"]'::jsonb,
    'Sign with HS256 using the public RSA key as the HMAC secret',
    false,
    15
  ),
  (
    2, 2,
    'Path Traversal Bypass',
    'Security Audit',
    'medium',
    'text',
    'Identify the exact HTTP status code (3 digits) an API should return when `path.resolve(baseDir, userPath)` escapes `baseDir`.',
    E'const target = path.resolve(SAFE_ROOT, req.query.file);\nif (!target.startsWith(SAFE_ROOT + path.sep)) {\n  return res.status(???).json({ error: "Access denied" });\n}',
    'javascript',
    null,
    '403',
    false,
    15
  ),
  (
    2, 3,
    'Race Condition in Balance Transfer',
    'Concurrency Bug',
    'hard',
    'mcq',
    'Two concurrent requests pass the `balance >= amount` check before either `UPDATE` runs (TOCTOU). Which PostgreSQL pattern eliminates this double-spend bug?',
    E'const { balance } = await db.query("SELECT balance FROM wallets WHERE id = $1", [id]);\nif (balance >= amount) {\n  await db.query("UPDATE wallets SET balance = balance - $1 WHERE id = $2", [amount, id]);\n}',
    'sql',
    '["Atomic UPDATE ... WHERE id = $1 AND balance >= $2 inside a transaction", "Use setTimeout before UPDATE", "Cache balance in localStorage", "Switch from POST to PUT"]'::jsonb,
    'Atomic UPDATE ... WHERE id = $1 AND balance >= $2 inside a transaction',
    false,
    15
  ),
  (
    2, 4,
    'ReDoS Catastrophic Backtracking',
    'Performance & Security',
    'hard',
    'mcq',
    'Which regular expression below is vulnerable to Regular Expression Denial of Service (ReDoS) on input `"aaaaaaaaaaaaaaaaaaaaaaaa!"`?',
    E'A) /^[a-z]+$/\nB) /^([a-z]+)+$/\nC) /^[0-9]{4}$/\nD) /^BH26-[A-Z0-9]{6}$/',
    'text',
    '["Pattern A", "Pattern B", "Pattern C", "Pattern D"]'::jsonb,
    'Pattern B',
    false,
    15
  ),
  (
    2, 5,
    'Prototype Pollution Sink',
    'Vulnerability Hunting',
    'hard',
    'text',
    'What special property key in JSON payloads can pollute `Object.prototype` when merged recursively without sanitization?',
    E'function merge(target, src) {\n  for (const k of Object.keys(src)) {\n    if (typeof src[k] === "object") merge(target[k] ??= {}, src[k]);\n    else target[k] = src[k];\n  }\n}',
    'javascript',
    null,
    '__proto__',
    true,
    15
  ),
  (
    2, 6,
    'SSRF Metadata Endpoint Defense',
    'Cloud Security',
    'medium',
    'mcq',
    'To prevent Server-Side Request Forgery (SSRF) against cloud instance metadata services (AWS/GCP/Azure), which IP range must outbound fetchers block?',
    E'app.post("/webhook-test", async (req, res) => {\n  const response = await fetch(req.body.url);\n  res.send(await response.text());\n});',
    'javascript',
    '["169.254.169.254/32 (link-local metadata)", "8.8.8.8/32", "1.1.1.1/32", "151.101.1.140/32"]'::jsonb,
    '169.254.169.254/32 (link-local metadata)',
    false,
    15
  );

INSERT INTO public.announcements (title, body, priority, pinned)
VALUES
  (
    'Welcome to BUG HUNT 2026',
    'Ensure your team saves its generated Team ID immediately after registration. Round 1 (60 pts) and Round 2 (90 pts) combine for a 150-point maximum score.',
    'info',
    true
  ),
  (
    'Auto-Save & Server Grading Active',
    'All challenge answers auto-save continuously while a round is active. Final scores are calculated exclusively server-side upon submission.',
    'warning',
    false
  );
