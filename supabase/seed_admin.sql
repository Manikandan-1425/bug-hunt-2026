-- ============================================================================
-- BUG HUNT 2026 - Promote an existing Supabase Auth user to Administrator
-- INSTRUCTIONS:
-- 1. Create the administrator user in Supabase Dashboard -> Authentication -> Users
--    (or sign them up via Supabase Auth). Never store admin passwords in source code.
-- 2. Replace 'REPLACE_WITH_ADMIN_EMAIL' below with that user's email and run in SQL Editor.
-- ============================================================================

INSERT INTO public.admin_users (user_id, email, full_name)
SELECT id, email, COALESCE(raw_user_meta_data->>'full_name', 'Competition Administrator')
FROM auth.users
WHERE lower(email) = lower('REPLACE_WITH_ADMIN_EMAIL')
ON CONFLICT (user_id) DO NOTHING;
