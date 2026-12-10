-- Supabase gives signed-in users broad default permissions on new tables. Keep only what the
-- CRM uses: reading the team list, and reading/writing records (row level security decides
-- which). TRUNCATE in particular ignores row level security, so nobody but the server gets it.
revoke all on public.members, public.records, public.setup_claims from anon, authenticated;
grant select on public.members to authenticated;
grant select, insert, update, delete on public.records to authenticated;
