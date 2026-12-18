# BUG HUNT 2026 — Competition Management Platform

A full-stack cybersecurity and debugging competition management web application built with **React**, **Vite**, **Tailwind CSS**, and **Supabase**, configured for **Vercel** deployment.

## Key Features

- **Public Homepage (`/`)**: Event overview, two-round structure, rules & regulations, competition schedule, and quick navigation to Team Registration, Team Login, and Public Leaderboard (Team IDs are never exposed publicly).
- **Team Registration (`/register`)**: Collects team name, college name, team leader details, up to 3 team members, and password, then automatically generates a unique `BH26-XXXXXX` Team ID.
- **Team Login (`/login`)**: Authenticates teams using their unique Team ID and password.
- **Team Dashboard (`/dashboard`)**: Displays team profile, round status, server-verified score out of 150, live countdown timer, announcements, and an interactive **Round Arena** with continuous **automatic answer saving** and **server-side score calculation**.
- **Public Leaderboard (`/leaderboard`)**: Open to anyone without login; displays team rank, team name, college, round scores, and total score out of 150.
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
   - `supabase/seed_questions.sql` (optional starter Round 1 & Round 2 questions totaling 150 points)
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
