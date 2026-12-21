-- 0016: Templates are managed by Admins only.
--
-- Before: Managers could create and edit message templates (delete was already Admin-only, 0013).
-- Now only an Admin can create, edit or delete a template. Every signed-in member can still READ
-- templates, because the WhatsApp and email send dialogs (used by every role) offer them to fill
-- in a message; that is "using" a template, not managing one.
--
-- Nothing else changes: no rows are touched, and every other module keeps its rules.
-- Safe to run more than once.

drop policy if exists templates_i on public.templates;
create policy templates_i on public.templates for insert to authenticated
  with check (private.is_admin());

drop policy if exists templates_u on public.templates;
create policy templates_u on public.templates for update to authenticated
  using (private.is_admin()) with check (private.is_admin());

drop policy if exists templates_d on public.templates;
create policy templates_d on public.templates for delete to authenticated
  using (private.is_admin());

-- the old single table (kept as a backup): template rows there are Admin-only to write as well.
-- Restrictive policies are ANDed with the existing ones, so other collections are unaffected.
drop policy if exists records_tpl_admin_i on public.records;
create policy records_tpl_admin_i on public.records as restrictive for insert to authenticated
  with check (col <> 'templates' or private.is_admin());
drop policy if exists records_tpl_admin_u on public.records;
create policy records_tpl_admin_u on public.records as restrictive for update to authenticated
  using (col <> 'templates' or private.is_admin()) with check (col <> 'templates' or private.is_admin());
