-- 0017: module access per role, set by an Admin with the checkboxes in
-- Settings → Users & Roles → "What each role can do".
--
-- Where it is stored: the settings document (public.app_settings, id 'settings'), key
--   rolePerms = { "Manager": { "<module>": true|false, ... }, "Sales Rep": { ... } }
-- Only an Admin can change it: private.guard_app_settings already keeps every key except
-- pipelines/targets/scoring/assign (Managers) and the assign counters (Sales Reps) as it was.
--
-- What is enforced here: a Manager or Sales Rep whose role has a module unchecked can't create,
-- change or delete that module's data (insert/update/delete on its tables), through the app or
-- the API. A module with no saved choice keeps the rules from before (allowed; templates stay
-- Admin-only through 0016). Reading is not blocked, because other modules show these records
-- (an invoice shows its product and account names, the send dialogs offer templates); the app
-- hides the module itself from the sidebar and its pages.
--
-- Admins always have every module. Marketing keeps its own rules (0015). The server's secret key
-- (website forms, Google Sheet sync) is not signed in as a member and is not affected.
-- Restrictive policies are ANDed with the existing ones, so the existing record rules (Sales Reps
-- see and change only their own records, Admin-only delete, …) all still apply.
-- No rows are changed. Safe to run more than once.

create or replace function private.module_ok(module text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare r text; v jsonb;
begin
  if auth.uid() is null then return true; end if;          -- the server's own key
  r := private.my_role();
  if r is null then return false; end if;
  if r not in ('Manager', 'Sales Rep') then return true; end if;   -- Admin; Marketing has its own rules
  select s.doc -> 'rolePerms' -> r -> module into v from public.app_settings s where s.id = 'settings';
  if v is null or jsonb_typeof(v) <> 'boolean' then return true; end if;  -- no choice saved: as before
  return v::text::boolean;
end $$;
grant execute on function private.module_ok(text) to authenticated;

do $$
declare x record;
begin
  for x in select * from (values
    ('leads', 'leads'), ('contacts', 'contacts'), ('accounts', 'accounts'), ('deals', 'deals'),
    ('tasks', 'activities'), ('meetings', 'activities'), ('calls', 'activities'),
    ('products', 'products'), ('quotes', 'quotes'), ('quote_items', 'quotes'),
    ('proformas', 'proformas'), ('proforma_items', 'proformas'),
    ('invoices', 'invoices'), ('invoice_items', 'invoices'), ('invoice_payments', 'invoices'),
    ('campaigns', 'campaigns'), ('cases', 'cases'), ('reports', 'reports'), ('templates', 'templates'),
    ('workflows', 'automation'), ('web_forms', 'automation')
  ) as t(tbl, module) loop
    if to_regclass('public.' || x.tbl) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', x.tbl || '_perm_i', x.tbl);
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (private.module_ok(%L))', x.tbl || '_perm_i', x.tbl, x.module);
    execute format('drop policy if exists %I on public.%I', x.tbl || '_perm_u', x.tbl);
    execute format('create policy %I on public.%I as restrictive for update to authenticated using (private.module_ok(%L)) with check (private.module_ok(%L))', x.tbl || '_perm_u', x.tbl, x.module, x.module);
    execute format('drop policy if exists %I on public.%I', x.tbl || '_perm_d', x.tbl);
    execute format('create policy %I on public.%I as restrictive for delete to authenticated using (private.module_ok(%L))', x.tbl || '_perm_d', x.tbl, x.module);
  end loop;
end $$;
