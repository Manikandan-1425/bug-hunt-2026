-- ============================================================================
-- BUG HUNT 2026 - Migration 009: Round 2 Output Master = 20 Questions (5 Marks Each, 60 Min)
-- ============================================================================
-- 1. Updates Round 2 configuration: 20 multiline output prediction questions,
--    5 marks each = 100 max marks, 60-minute duration (Round 1 stays 30m / 40m).
-- 2. Keeps 140 total competition score (40 + 100) and all teams qualify (no elimination).
-- 3. Updates Round 2 Q1-Q10 points from 10 -> 5 and idempotently inserts Q11-Q20
--    (6 Easy, 8 Medium, 6 Hard overall in Round 2) using deterministic UUIDs.
-- 4. Preserves all existing registered teams, submissions, answers, and Round 1 data.
-- ============================================================================

-- 1. Update Round 2 metadata and 60-minute duration
UPDATE public.rounds
SET
  title = 'ROUND 2 – OUTPUT MASTER',
  subtitle = '20 Output Prediction Problems • 5 Marks Each • 60 Minutes',
  description = 'Predict the exact multiline console output for 20 code challenges (6 Easy, 8 Medium, 6 Hard • 5 marks each). All teams qualify with no elimination.',
  duration_minutes = 60,
  max_score = 100,
  ends_at = CASE
    WHEN status = 'active' AND starts_at IS NOT NULL
      THEN starts_at + interval '60 minutes'
    ELSE ends_at
  END,
  remaining_seconds = CASE
    WHEN status IN ('upcoming', 'paused') AND paused_at IS NULL
      THEN 3600
    ELSE remaining_seconds
  END,
  updated_at = now()
WHERE id = 2;

-- 2. Update Round 2 Q1-Q10 to 5 marks each and idempotently insert Q11-Q20 (5 marks each)
INSERT INTO public.questions (
  id, round_id, order_index, title, category, difficulty, question_type,
  prompt, code_snippet, language, options, correct_answer, case_sensitive, points
)
VALUES
  (
    '22222222-2026-4002-8002-000000000001'::uuid,
    2, 1, 'Parity Branch Trace', 'Output Prediction', 'easy', 'text',
    'Predict the exact multiline output printed to stdout by this Python snippet.',
    E'for i in range(1, 5):\n    if i % 2 == 0:\n        print(f"E:{i * 2}")\n    else:\n        print(f"O:{i}")',
    'python', NULL, E'O:1\nE:4\nO:3\nE:8', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000002'::uuid,
    2, 2, 'Array Slice & Reverse Join', 'Output Prediction', 'easy', 'text',
    'Predict the exact multiline console output produced by this JavaScript code.',
    E'const tags = [\x27alpha\x27, \x27beta\x27, \x27gamma\x27, \x27delta\x27];\nconst picked = tags.slice(1, 3);\nconsole.log(picked.join(\x27-\x27));\nconsole.log(tags.length);\nconsole.log(picked.reverse().join(\x27 | \x27));',
    'javascript', NULL, E'beta-gamma\n4\ngamma | beta', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000003'::uuid,
    2, 3, 'Pointer Arithmetic Trace', 'Output Prediction', 'easy', 'text',
    'Predict the exact multiline output printed by this C program.',
    E'#include <stdio.h>\nint main(void) {\n    int a = 5, b = 9;\n    int *p = &a;\n    *p += b;\n    b = *p - b;\n    printf("a=%d\\n", a);\n    printf("b=%d\\n", b);\n    return 0;\n}',
    'c', NULL, E'a=14\nb=5', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000004'::uuid,
    2, 4, 'List Alias vs Shallow Copy', 'Output Prediction', 'medium', 'text',
    'Predict the exact multiline stdout printed by this Python reference/copy example.',
    E'a = [10, 20, 30]\nb = a\nc = a[:]\nb[1] = 99\nc.append(40)\nprint(a)\nprint(b)\nprint(c)',
    'python', NULL, E'[10, 99, 30]\n[10, 99, 30]\n[10, 20, 30, 40]', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000005'::uuid,
    2, 5, 'Event Loop Scheduling Order', 'Output Prediction', 'medium', 'text',
    'Predict the exact execution order printed to the JavaScript console.',
    E'console.log(\x27Start\x27);\nsetTimeout(() => console.log(\x27Timer\x27), 0);\nPromise.resolve().then(() => console.log(\x27Promise\x27));\nconsole.log(\x27End\x27);',
    'javascript', NULL, E'Start\nEnd\nPromise\nTimer', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000006'::uuid,
    2, 6, 'Sorted Log Frequency Table', 'Output Prediction', 'medium', 'text',
    'Predict the exact multiline stdout printed by this Python log aggregator.',
    E'logs = ["WARN", "INFO", "WARN", "ERR", "INFO", "WARN"]\ncounts = {}\nfor lvl in logs:\n    counts[lvl] = counts.get(lvl, 0) + 1\nfor k in sorted(counts):\n    print(f"{k}={counts[k]}")',
    'python', NULL, E'ERR=1\nINFO=2\nWARN=3', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000007'::uuid,
    2, 7, 'Independent Closure Counters', 'Output Prediction', 'medium', 'text',
    'Predict the exact multiline console output produced by these two closure instances.',
    E'function makeCounter(start) {\n  let n = start;\n  return () => ++n;\n}\nconst c1 = makeCounter(10);\nconst c2 = makeCounter(20);\nconsole.log(c1());\nconsole.log(c1());\nconsole.log(c2());',
    'javascript', NULL, E'11\n12\n21', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000008'::uuid,
    2, 8, 'Async Await & Microtask Interleaving', 'Output Prediction', 'hard', 'text',
    'Predict the exact multiline console output of this async JavaScript execution trace.',
    E'async function probe() {\n  console.log(\x27P1\x27);\n  await Promise.resolve();\n  console.log(\x27P2\x27);\n}\nconsole.log(\x27M1\x27);\nprobe();\nPromise.resolve().then(() => console.log(\x27T1\x27));\nconsole.log(\x27M2\x27);',
    'javascript', NULL, E'M1\nP1\nM2\nP2\nT1', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000009'::uuid,
    2, 9, 'Recursive Call Stack Unwinding', 'Output Prediction', 'hard', 'text',
    'Predict the exact multiline output generated as fold(3) descends and unwinds.',
    E'def fold(n):\n    if n <= 1:\n        print(f"base:{n}")\n        return n\n    print(f"pre:{n}")\n    res = n + fold(n - 1)\n    print(f"post:{n}->{res}")\n    return res\n\nprint(f"final:{fold(3)}")',
    'python', NULL, E'pre:3\npre:2\nbase:1\npost:2->3\npost:3->6\nfinal:6', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000010'::uuid,
    2, 10, 'Static Accumulator & Bitwise XOR', 'Output Prediction', 'hard', 'text',
    'Predict the exact multiline output printed by this C function with a static accumulator.',
    E'#include <stdio.h>\nint step(int x) {\n    static int acc = 1;\n    acc = (acc << 1) ^ x;\n    return acc;\n}\nint main(void) {\n    for (int i = 1; i <= 3; i++) {\n        printf("step%d=%d\\n", i, step(i));\n    }\n    return 0;\n}',
    'c', NULL, E'step1=3\nstep2=4\nstep3=11', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000011'::uuid,
    2, 11, 'String Slicing & Case Transform', 'Output Prediction', 'easy', 'text',
    'Predict the exact multiline output printed to stdout by this Python slicing snippet.',
    E'word = "CyberSecurity"\nprint(word[:5].upper())\nprint(word[5:].lower())\nprint(len(word))',
    'python', NULL, E'CYBER\nsecurity\n13', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000012'::uuid,
    2, 12, 'Filter, Map & Reduce Pipeline', 'Output Prediction', 'easy', 'text',
    'Predict the exact multiline console output produced by this JavaScript array pipeline.',
    E'const vals = [3, 8, 2, 7, 4];\nconst evens = vals.filter((x) => x % 2 === 0);\nconsole.log(evens.join(\x27,\x27));\nconsole.log(evens.map((x) => x * 10).join(\x27 \x27));\nconsole.log(evens.reduce((a, b) => a + b, 0));',
    'javascript', NULL, E'8,2,4\n80 20 40\n14', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000013'::uuid,
    2, 13, 'Pre and Post Increment Trace', 'Output Prediction', 'easy', 'text',
    'Predict the exact multiline output printed by this C increment operator trace.',
    E'#include <stdio.h>\nint main(void) {\n    int x = 4, y = 10;\n    int r1 = ++x + y--;\n    int r2 = x++ + --y;\n    printf("r1=%d\\n", r1);\n    printf("r2=%d\\n", r2);\n    printf("end:%d,%d\\n", x, y);\n    return 0;\n}',
    'c', NULL, E'r1=15\nr2=13\nend:6,8', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000014'::uuid,
    2, 14, 'Tuple Unpacking State Swap', 'Output Prediction', 'medium', 'text',
    'Predict the exact multiline stdout printed by this Python tuple-unpacking loop.',
    E'a, b = 1, 2\nfor step in range(1, 4):\n    a, b = b, a + b\n    print(f"{step}:{a},{b}")',
    'python', NULL, E'1:2,3\n2:3,5\n3:5,8', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000015'::uuid,
    2, 15, 'Destructuring Defaults & Object Spread', 'Output Prediction', 'medium', 'text',
    'Predict the exact multiline console output from this JavaScript spread & destructuring trace.',
    E'const base = { host: \x27localhost\x27, port: 3000, tls: false };\nconst prod = { ...base, port: 8443, tls: true };\nconst { host, port = 80, region = \x27ap-south\x27 } = prod;\nconsole.log(`${host}:${port}`);\nconsole.log(`tls=${prod.tls}`);\nconsole.log(`region=${region}`);',
    'javascript', NULL, E'localhost:8443\ntls=true\nregion=ap-south', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000016'::uuid,
    2, 16, 'Exception Try Else Finally Flow', 'Output Prediction', 'medium', 'text',
    'Predict the exact multiline stdout printed across both divide() calls.',
    E'def divide(a, b):\n    try:\n        res = a // b\n    except ZeroDivisionError:\n        print("ZERO_ERR")\n    else:\n        print(f"OK:{res}")\n    finally:\n        print("CLEANUP")\n\ndivide(15, 4)\ndivide(10, 0)',
    'python', NULL, E'OK:3\nCLEANUP\nZERO_ERR\nCLEANUP', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000017'::uuid,
    2, 17, 'Block Scope Variable Shadowing', 'Output Prediction', 'medium', 'text',
    'Predict the exact multiline console output produced by this JavaScript lexical scoping snippet.',
    E'let mode = \x27GLOBAL\x27;\nfunction check(flag) {\n  if (flag) {\n    let mode = \x27LOCAL\x27;\n    console.log(\x27in:\x27 + mode);\n  }\n  console.log(\x27fn:\x27 + mode);\n}\ncheck(true);\nconsole.log(\x27top:\x27 + mode);',
    'javascript', NULL, E'in:LOCAL\nfn:GLOBAL\ntop:GLOBAL', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000018'::uuid,
    2, 18, 'Promise Chain Throw Recovery', 'Output Prediction', 'hard', 'text',
    'Predict the exact multiline console output produced by this JavaScript promise chain.',
    E'Promise.resolve(2)\n  .then((n) => {\n    console.log(\x27T1:\x27 + n);\n    return n * 3;\n  })\n  .then((n) => {\n    console.log(\x27T2:\x27 + n);\n    throw new Error(\x27BOOM\x27);\n  })\n  .catch((err) => {\n    console.log(\x27ERR:\x27 + err.message);\n    return 99;\n  })\n  .then((n) => {\n    console.log(\x27FINAL:\x27 + n);\n  });',
    'javascript', NULL, E'T1:2\nT2:6\nERR:BOOM\nFINAL:99', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000019'::uuid,
    2, 19, 'Lazy Generator Consumption Trace', 'Output Prediction', 'hard', 'text',
    'Predict the exact multiline stdout printed when this Python generator is consumed step by step.',
    E'def gen_codes(limit):\n    for i in range(1, limit + 1):\n        print(f"gen:{i}")\n        yield i * 10\n\ng = gen_codes(3)\nfirst = next(g)\nrest = list(g)\nprint(f"first={first}")\nprint(f"rest={rest}")',
    'python', NULL, E'gen:1\ngen:2\ngen:3\nfirst=10\nrest=[20, 30]', true, 5
  ),
  (
    '22222222-2026-4002-8002-000000000020'::uuid,
    2, 20, 'Pointer Offset & Bitmask Builder', 'Output Prediction', 'hard', 'text',
    'Predict the exact multiline output printed by this C pointer offset and bitmask loop.',
    E'#include <stdio.h>\nint main(void) {\n    int data[] = {4, 7, 12, 15, 22};\n    int *ptr = data + 1;\n    int mask = 0;\n    for (int i = 0; i < 3; i++) {\n        int val = *(ptr + i);\n        printf("idx%d=%d\\n", i, val);\n        mask |= (val & 1) << i;\n    }\n    printf("mask=%d\\n", mask);\n    return 0;\n}',
    'c', NULL, E'idx0=7\nidx1=12\nidx2=15\nmask=5', true, 5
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
