-- Fallback only: prefer Admin → Users on the live site to set section access.
-- Example: Notams only (legacy shape still supported by has_admin_tab).

UPDATE auth.users
SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"admin_role": "notams"}'::jsonb
WHERE email = 'their-email@example.com';

-- Custom sections example:
-- UPDATE auth.users
-- SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) ||
--   '{"admin_role":"custom","admin_tabs":["notams","messages"]}'::jsonb
-- WHERE email = 'their-email@example.com';

-- Full admin:
-- UPDATE auth.users
-- SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) ||
--   '{"admin_role":"full","admin_tabs":["notams","pilots","events","flyouts","messages"]}'::jsonb
-- WHERE email = 'their-email@example.com';
