-- 0023: granular View / Create / Edit / Delete permissions per role, module and submodule.
--
-- Stored in public.app_settings (id = 'settings') under:
--   roleAccess = { "Manager": { "<key>": { "v": bool, "c": bool, "e": bool, "d": bool } }, "Sales Rep": { ... } }
-- Only an Admin can change roleAccess or rolePerms (enforced by private.guard_app_settings()).
-- Keeps backward compatibility with rolePerms (0017), Admin-only templates writes (0016),
-- Marketing rules (0015 / 0021 / 0022), and Sales Rep record ownership (0002 / 0005).
-- Safe to run more than once.

create or replace function private.crud_perm_map(p_module text, out parent_tab text, out sub_key text)
language plpgsql immutable set search_path = '' as $$
begin
  case p_module
    when 'leads' then parent_tab := 'leads'; sub_key := 'leads.records';
    when 'invalidleads' then parent_tab := 'leads'; sub_key := 'leads.invalid';
    when 'leads.assign' then parent_tab := 'leads'; sub_key := 'leads.assign';
    when 'contacts' then parent_tab := 'contacts'; sub_key := 'contacts.records';
    when 'accounts' then parent_tab := 'accounts'; sub_key := 'accounts.records';
    when 'deals' then parent_tab := 'deals'; sub_key := 'deals.records';
    when 'tasks' then parent_tab := 'activities'; sub_key := 'activities.tasks';
    when 'meetings' then parent_tab := 'activities'; sub_key := 'activities.meetings';
    when 'calls' then parent_tab := 'activities'; sub_key := 'activities.calls';
    when 'products' then parent_tab := 'products'; sub_key := 'products.records';
    when 'quotes' then parent_tab := 'quotes'; sub_key := 'quotes.records';
    when 'proformas' then parent_tab := 'proformas'; sub_key := 'proformas.records';
    when 'invoices' then parent_tab := 'invoices'; sub_key := 'invoices.records';
    when 'campaigns' then parent_tab := 'campaigns'; sub_key := 'campaigns.records';
    when 'cases' then parent_tab := 'cases'; sub_key := 'cases.records';
    when 'reports' then parent_tab := 'reports'; sub_key := 'reports.custom';
    when 'templates' then parent_tab := 'templates'; sub_key := 'templates.whatsapp';
    when 'workflows' then parent_tab := 'automation'; sub_key := 'automation.workflows';
    when 'webforms' then parent_tab := 'automation'; sub_key := 'automation.webforms';
    when 'automation.scoring' then parent_tab := 'automation'; sub_key := 'automation.scoring';
    when 'automation.assign' then parent_tab := 'automation'; sub_key := 'automation.assign';
    when 'forecasts.targets' then parent_tab := 'forecasts'; sub_key := 'forecasts.targets';
    when 'settings.pipelines' then parent_tab := 'settings'; sub_key := 'settings.pipelines';
    else parent_tab := p_module; sub_key := p_module;
  end case;
end $$;

create or replace function private.crud_default(p_role text, p_parent text, p_sub text, p_op text) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_op = 'd' then false
    when p_parent = 'templates' then false
    when p_role = 'Sales Rep' and p_parent in ('products', 'campaigns', 'automation', 'settings') then false
    when p_role = 'Sales Rep' and p_sub in ('leads.invalid', 'leads.assign') then false
    when p_role = 'Sales Rep' and p_sub = 'forecasts.targets' and p_op in ('c', 'e') then false
    else true
  end
$$;

create or replace function private.crud_ok(p_module text, p_op text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  r text;
  doc jsonb;
  ra jsonb;
  rp jsonb;
  m record;
  entry jsonb;
  v_ok boolean;
  op_ok boolean;
  leg jsonb;
begin
  if auth.uid() is null then return true; end if; -- server service key
  r := private.my_role();
  if r is null then return false; end if;
  if r = 'Admin' then return true; end if;
  if r = 'Marketing' then
    return (p_module = 'leads' and p_op = 'v')
        or (p_module = 'invalidleads' and p_op in ('v', 'e'))
        or (p_module = 'leads.assign' and p_op in ('c', 'e'));
  end if;
  if r not in ('Manager', 'Sales Rep') then return false; end if;

  select * into m from private.crud_perm_map(p_module);
  select s.doc into doc from public.app_settings s where s.id = 'settings';
  ra := coalesce(doc -> 'roleAccess' -> r, '{}'::jsonb);
  rp := coalesce(doc -> 'rolePerms' -> r, '{}'::jsonb);

  if jsonb_typeof(ra -> m.sub_key) = 'object' then
    entry := ra -> m.sub_key;
  elsif jsonb_typeof(ra -> m.parent_tab) = 'object' then
    entry := ra -> m.parent_tab;
  end if;

  if entry is not null then
    if jsonb_typeof(entry -> 'v') = 'boolean' then
      v_ok := (entry -> 'v')::text::boolean;
    else
      v_ok := private.crud_default(r, m.parent_tab, m.sub_key, 'v');
    end if;
    if p_op = 'v' then return v_ok; end if;
    if not v_ok then return false; end if;
    if jsonb_typeof(entry -> p_op) = 'boolean' then
      return (entry -> p_op)::text::boolean;
    end if;
    return private.crud_default(r, m.parent_tab, m.sub_key, p_op);
  end if;

  leg := rp -> m.parent_tab;
  if jsonb_typeof(leg) = 'boolean' then
    if not (leg::text::boolean) then return false; end if;
    if p_op = 'v' then return true; end if;
    return private.crud_default(r, m.parent_tab, m.sub_key, p_op);
  end if;

  v_ok := private.crud_default(r, m.parent_tab, m.sub_key, 'v');
  if p_op = 'v' then return v_ok; end if;
  if not v_ok then return false; end if;
  op_ok := private.crud_default(r, m.parent_tab, m.sub_key, p_op);
  return op_ok;
end $$;
grant execute on function private.crud_ok(text, text) to authenticated;

-- Keep legacy private.module_ok aligned with crud_ok (write requires c or e)
create or replace function private.module_ok(module text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.crud_ok(module, 'c') or private.crud_ok(module, 'e')
$$;

-- Apply granular restrictive View / Create / Edit policies on module tables, and CRUD-aware Delete policies.
-- Note: products, campaigns and templates keep SELECT open so foreign-key lookups (invoices, leads, send dialogs)
-- continue showing names even when those tabs are hidden for a role.
do $$
declare x record;
begin
  for x in select * from (values
    ('leads', 'leads', true, true),
    ('contacts', 'contacts', true, true),
    ('accounts', 'accounts', true, true),
    ('deals', 'deals', true, true),
    ('tasks', 'tasks', true, true),
    ('meetings', 'meetings', true, true),
    ('calls', 'calls', true, true),
    ('products', 'products', false, false),
    ('quotes', 'quotes', true, true),
    ('proformas', 'proformas', true, true),
    ('invoices', 'invoices', true, true),
    ('campaigns', 'campaigns', false, false),
    ('cases', 'cases', true, true),
    ('reports', 'reports', true, true),
    ('templates', 'templates', false, false),
    ('workflows', 'workflows', true, false),
    ('web_forms', 'webforms', true, false),
    ('invalid_leads', 'invalidleads', true, true)
  ) as t(tbl, module, guard_read, owned) loop
    if to_regclass('public.' || x.tbl) is null then continue; end if;

    execute format('drop policy if exists %I on public.%I', x.tbl || '_perm_r', x.tbl);
    if x.guard_read then
      execute format('create policy %I on public.%I as restrictive for select to authenticated using ((select private.crud_ok(%L, %L)))',
                     x.tbl || '_perm_r', x.tbl, x.module, 'v');
    end if;

    -- crm_put uses INSERT ... ON CONFLICT DO UPDATE, so existing rows pass INSERT check and hit UPDATE check.
    -- The permission check (worked out once per statement) comes first, so the per-row lookup runs only when it fails.
    execute format('drop policy if exists %I on public.%I', x.tbl || '_perm_i', x.tbl);
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check ((select private.crud_ok(%L, %L)) or private.row_exists(%L, id))',
                   x.tbl || '_perm_i', x.tbl, x.module, 'c', x.tbl);

    execute format('drop policy if exists %I on public.%I', x.tbl || '_perm_u', x.tbl);
    execute format('create policy %I on public.%I as restrictive for update to authenticated using ((select private.crud_ok(%L, %L))) with check ((select private.crud_ok(%L, %L)))',
                   x.tbl || '_perm_u', x.tbl, x.module, 'e', x.module, 'e');

    execute format('drop policy if exists %I on public.%I', x.tbl || '_perm_d', x.tbl);
    execute format('drop policy if exists %I on public.%I', x.tbl || '_d', x.tbl);
    if x.tbl = 'leads' then
      execute format($p$create policy %I on public.%I for delete to authenticated using (
        (select private.is_admin())
        or ((select private.crud_ok('leads', 'd')) and ((select private.is_manager()) or owner_id = (select private.my_id())))
        or (lead_status = 'Converted' and (select private.crud_ok('leads', 'e')) and ((select private.is_manager()) or owner_id = (select private.my_id()))))$p$,
        x.tbl || '_d', x.tbl);
    elsif x.owned then
      execute format($p$create policy %I on public.%I for delete to authenticated using (
        (select private.is_admin())
        or ((select private.crud_ok(%L, 'd')) and ((select private.is_manager()) or owner_id = (select private.my_id()))))$p$,
        x.tbl || '_d', x.tbl, x.module);
    else
      execute format($p$create policy %I on public.%I for delete to authenticated using (
        (select private.is_admin())
        or ((select private.crud_ok(%L, 'd')) and (select private.is_manager())))$p$,
        x.tbl || '_d', x.tbl, x.module);
    end if;
  end loop;

  -- Line items & payments are rewritten when saving their parent document (Create or Edit on parent)
  for x in select * from (values
    ('quote_items', 'quotes'),
    ('proforma_items', 'proformas'),
    ('invoice_items', 'invoices'),
    ('invoice_payments', 'invoices')
  ) as t(tbl, module) loop
    if to_regclass('public.' || x.tbl) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', x.tbl || '_perm_i', x.tbl);
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check ((select private.crud_ok(%L, %L)) or (select private.crud_ok(%L, %L)))',
                   x.tbl || '_perm_i', x.tbl, x.module, 'c', x.module, 'e');
    execute format('drop policy if exists %I on public.%I', x.tbl || '_perm_u', x.tbl);
    execute format('create policy %I on public.%I as restrictive for update to authenticated using ((select private.crud_ok(%L, %L)) or (select private.crud_ok(%L, %L))) with check ((select private.crud_ok(%L, %L)) or (select private.crud_ok(%L, %L)))',
                   x.tbl || '_perm_u', x.tbl, x.module, 'c', x.module, 'e', x.module, 'c', x.module, 'e');
    execute format('drop policy if exists %I on public.%I', x.tbl || '_perm_d', x.tbl);
    execute format('create policy %I on public.%I as restrictive for delete to authenticated using ((select private.crud_ok(%L, %L)) or (select private.crud_ok(%L, %L)))',
                   x.tbl || '_perm_d', x.tbl, x.module, 'c', x.module, 'e');
  end loop;
end $$;

-- Update crm_delete error check so Managers/Sales Reps with Delete enabled do not get blocked
create or replace function public.crm_delete(p_col text, p_id text) returns void
language plpgsql security invoker set search_path = '' as $$
declare t text; n int;
begin
  if p_col = 'config' then raise exception 'Settings can''t be deleted' using errcode = '42501'; end if;
  select m.tbl into t from private.crm_modules m where m.col = p_col;
  if t is null then raise exception 'Unknown collection %', p_col using errcode = '22023'; end if;
  execute format('delete from public.%I where id = $1', t) using p_id;
  get diagnostics n = row_count;
  if n = 0 and not private.is_admin() and not private.crud_ok(p_col, 'd') then
    raise exception 'Your role does not allow deleting in this module' using errcode = '42501';
  end if;
end $$;

-- Update guard_app_settings so Managers can only update manager_keys allowed by roleAccess,
-- while roleAccess / rolePerms stay strictly Admin-only.
create or replace function private.guard_app_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r text := private.my_role();
  old_doc jsonb := case when tg_op = 'UPDATE' then old.doc else '{}'::jsonb end;
  merged jsonb; k text;
  perm_for text;
begin
  if auth.uid() is not null then
    if r is null then
      raise exception 'Not a member of this CRM' using errcode = '42501';
    elsif r = 'Marketing' then
      raise exception 'Marketing users cannot change settings' using errcode = '42501';
    elsif r = 'Manager' then
      merged := old_doc;
      for k, perm_for in select * from (values
        ('pipelines', 'settings.pipelines'),
        ('targets', 'forecasts.targets'),
        ('scoring', 'automation.scoring'),
        ('assign', 'automation.assign')
      ) as t(k, perm) loop
        if new.doc ? k and (private.crud_ok(perm_for, 'c') or private.crud_ok(perm_for, 'e')) then
          merged := merged || jsonb_build_object(k, new.doc -> k);
        end if;
      end loop;
      new.doc := merged;
    elsif r = 'Sales Rep' then
      merged := old_doc;
      if jsonb_typeof(old_doc -> 'assign') = 'object' and jsonb_typeof(new.doc -> 'assign') = 'object' then
        for k in select jsonb_object_keys(old_doc -> 'assign') loop
          if new.doc -> 'assign' -> k ? 'next' then
            merged := jsonb_set(merged, array['assign', k, 'next'], new.doc -> 'assign' -> k -> 'next');
          end if;
        end loop;
      end if;
      new.doc := merged;
    elsif r <> 'Admin' then
      raise exception 'Your role cannot change settings' using errcode = '42501';
    end if;
  end if;
  new.doc := new.doc || jsonb_build_object(
    'users', coalesce((select jsonb_agg(m.name order by m.created_at) from public.members m where m.active), '[]'::jsonb),
    'roles', coalesce((select jsonb_object_agg(m.name, m.role) from public.members m where m.active), '{}'::jsonb),
    'profiles', coalesce((select jsonb_object_agg(m.name, jsonb_build_object('languages', to_jsonb(m.languages), 'states', to_jsonb(m.states)))
                          from public.members m where m.active), '{}'::jsonb));
  return new;
end $$;

-- Update assign_leads so Manager respects leads.assign permission
create or replace function public.assign_leads(p_moves jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r text := private.my_role();
  who text := private.my_name();
  mv jsonb;
  rep uuid;
  rep_name text;
  lid text;
  n integer := 0;
begin
  if r is null or r not in ('Admin', 'Manager', 'Marketing') then
    raise exception 'Only Admins, Managers and Marketing can auto-assign leads' using errcode = '42501';
  end if;
  if r = 'Manager' and not (private.crud_ok('leads.assign', 'c') or private.crud_ok('leads.assign', 'e')) then
    raise exception 'Your role does not allow lead assignment' using errcode = '42501';
  end if;
  if p_moves is null or jsonb_typeof(p_moves) <> 'array' then
    raise exception 'Expected a list of {id, owner}' using errcode = '22023';
  end if;
  if jsonb_array_length(p_moves) > 5000 then
    raise exception 'At most 5000 leads at a time' using errcode = '22023';
  end if;

  for mv in select * from jsonb_array_elements(p_moves) loop
    lid := mv ->> 'id';
    rep_name := btrim(coalesce(mv ->> 'owner', ''));
    select m.user_id into rep from public.members m
     where m.name = rep_name and m.active and m.role = 'Sales Rep' limit 1;
    if rep is null then
      raise exception 'Leads can only be assigned to an active Sales Rep (not "%")', rep_name using errcode = '22023';
    end if;

    update public.leads set owner_id = rep, client_id = null where id = lid and owner_id is null;
    if found then
      n := n + 1;
      insert into public.record_history (module, record_id, at, by, msg)
      values ('leads', lid, (now() at time zone 'Asia/Kolkata')::timestamp(0), coalesce(who, 'Auto-assign'),
              'Lead Owner changed to "' || rep_name || '" (auto-assign)');
      update public.tasks set owner_id = rep, client_id = null where lead_id = lid and owner_id is null;
    end if;
  end loop;
  return n;
end $$;
