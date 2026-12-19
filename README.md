# BUG HUNT 2026 — Competition Management Platform

A full-stack cybersecurity and debugging competition management web application built with **React**, **Vite**, **Tailwind CSS**, and **Supabase**, configured for **Vercel** deployment.

## Key Features

- **Public Homepage (`/`)**: Event overview, two-round structure, rules & regulations, competition schedule, and quick navigation to Team Registration, Team Login, and Public Leaderboard (Team IDs are never exposed publicly).
- **Team Registration (`/register`)**: Collects team name, college name, team leader details, up to 3 team members, and password, then automatically generates a unique `BH26-XXXXXX` Team ID.
- **Team Login (`/login`)**: Authenticates teams using their unique Team ID and password.
- **Team Dashboard (`/dashboard`)**: Displays team profile, round status, server-verified score out of 140, live countdown timer, announcements, and an interactive **Round Arena** with continuous **automatic answer saving** and **server-side score calculation**.
- **Public Leaderboard (`/leaderboard`)**: Open to anyone without login; displays team rank, team name, college, round scores, and total score out of 140.
- **Secure Admin Portal (`/admin/login` & `/admin`)**: Separate administrator authentication verified against `admin_users` in Supabase (zero hardcoded credentials). Supports managing rounds, teams, questions, scores, announcements, leaderboard inspection, and CSV/JSON results export.

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the development server:
   ```bash
   npm run dev
   ```
   > Without `.env`, public pages, team registration, team login, auto-save, scoring, and leaderboard run in local browser preview mode. Administrator login requires a connected Supabase project.

## Connecting Supabase

1. Create a new project in [Supabase](https://supabase.com).
2. In **SQL Editor**, run in order:
   - `supabase/migrations/001_initial_schema.sql` (creates core tables, hardened RLS policies, internal Team ID generator, auto-save RPC, and server-side scoring RPCs)
   - `supabase/migrations/002_team_login_rate_limiting.sql` (creates `login_rate_limits` and the atomic `service_role`-only login rate-limiting RPCs)
   - `supabase/migrations/003_team_registration_hardening.sql` (adds case-insensitive unique indexes on `team_name`/`leader_email`, registration rate-limiting RPC, and locks down direct client registration RPC)
   - `supabase/migrations/004_round1_30min_duration.sql` (sets Round 1 duration to 30 minutes)
   - `supabase/migrations/005_restore_table_grants.sql` (restores table grants while enforcing RLS)
   - `supabase/migrations/006_round_sync_and_auto_close.sql` (enables Supabase Realtime on `rounds`, manual `Close Round`, and `00:00` auto-close)
   - `supabase/migrations/007_bug_spotter_and_output_master.sql` (sets Round 1 Bug Spotter = 40 marks / 20 MCQs, Round 2 Output Master = 100 marks, 140-mark cap, normalization, and idempotent question seed)
   - `supabase/migrations/008_realtime_sync_pause_violations.sql` (enables full Supabase Realtime sync, Pause/Resume/End Round, tab-switching penalties/locks, violation overrides, and team disable)
   - `supabase/migrations/009_round2_20_questions_60min.sql` (updates Round 2 Output Master to 20 multiline output prediction questions × 5 marks = 100 marks and 60 minutes)
3. Configure the dedicated `RATE_LIMIT_SECRET` server-side secret and deploy both public Edge Functions:
   ```bash
   supabase secrets set RATE_LIMIT_SECRET=<64-char-random-hex-secret>
   supabase functions deploy team-register --no-verify-jwt
   supabase functions deploy team-login --no-verify-jwt
   ```
4. In **Authentication → Providers → Email**:
   - Disable **Confirm email** so newly registered teams receive their Team ID and active session immediately.
5. Create your Administrator user in **Authentication → Users**, then run `supabase/seed_admin.sql` (replacing `REPLACE_WITH_ADMIN_EMAIL` with your admin email).
5. Copy `.env.example` to `.env` and fill in your Supabase URL and Anon Key:
   ```env
   VITE_SUPABASE_URL=https://your-project-ref.supabase.co
   VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
   ```

## Deploying to Vercel

1. Push this repository to GitHub/GitLab/Bitbucket and import it into Vercel.
2. `vercel.json` is included for React Router SPA rewrites.
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Vercel Project Settings → Environment Variables.
4. Deploy! Anyone with your Vercel URL can open the homepage, register teams, and view the public leaderboard without platform login.
