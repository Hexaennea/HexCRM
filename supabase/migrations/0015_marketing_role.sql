-- 0015: the Marketing role, and who assigns invalid leads.
--
-- Marketing users see the Leads page only: every lead (view-only) and the Invalid Leads tab.
-- They change nothing in any module, except assigning invalid leads.
--
-- Invalid leads (0014) are now assigned by Marketing and Admins, to active Sales Reps only.
-- Managers still see the whole queue but no longer assign. A Sales Rep sees and corrects only
-- the invalid leads assigned to them.
--
-- Also fixes 0014: the app saves with "insert, or update if it exists", and Postgres checks the
-- insert rule even when the row exists, so an assigned rep couldn't save a correction from the
-- app. The insert rule now lets the people who may update through; a brand-new row from a
-- signed-in person still needs Marketing or Admin (enforced in the trigger).

-- ------------------------------------------------------------------ role

alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check check (role in ('Admin', 'Manager', 'Sales Rep', 'Marketing'));

create or replace function private.is_marketing() returns boolean
language sql stable set search_path = '' as $$ select coalesce(private.my_role() = 'Marketing', false) $$;
create or replace function private.can_assign_invalid() returns boolean
language sql stable set search_path = '' as $$ select coalesce(private.my_role() in ('Admin', 'Marketing'), false) $$;
grant execute on function private.is_marketing(), private.can_assign_invalid() to authenticated;

-- ------------------------------------------------------------------ invalid leads

create or replace function private.guard_invalid_lead() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text := coalesce(private.member_name(auth.uid()), 'Sheet sync');
begin
  -- a new invalid lead comes from the import (no signed-in person) or from Marketing / an Admin;
  -- "insert" of a row that already exists is the app's save, which then becomes an update
  if tg_op = 'INSERT' and auth.uid() is not null and not private.can_assign_invalid()
     and not exists (select 1 from public.invalid_leads x where x.id = new.id) then
    raise exception 'Invalid leads come from the Sheet import' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    new.source_id := old.source_id; new.phone_number := old.phone_number; new.post_code := old.post_code;
    new.raw_created_time := old.raw_created_time; new.lead_created_at := old.lead_created_at;
    new.reasons := old.reasons; new.created_at := old.created_at;
  end if;
  if tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id then
    if tg_op = 'UPDATE' and auth.uid() is not null and not private.can_assign_invalid() then
      raise exception 'Only Marketing and Admins can assign invalid leads' using errcode = '42501';
    end if;
    if new.owner_id is not null and not exists (select 1 from public.members m where m.user_id = new.owner_id and m.active and m.role = 'Sales Rep') then
      raise exception 'Invalid leads can only be assigned to an active Sales Rep' using errcode = '23514';
    end if;
    if new.owner_id is null then
      new.assigned_by := null; new.assigned_at := null;
    else
      new.assigned_by := who; new.assigned_at := (now() at time zone 'Asia/Kolkata')::timestamp(0);
    end if;
    if tg_op = 'UPDATE' then
      insert into public.record_history (module, record_id, at, by, msg)
      values ('invalidleads', new.id, (now() at time zone 'Asia/Kolkata')::timestamp(0), who,
              case when new.owner_id is null then 'Unassigned'
                   else 'Assigned to ' || coalesce(private.member_name(new.owner_id), 'a user') end);
    end if;
  else
    new.assigned_by := old.assigned_by; new.assigned_at := old.assigned_at;
  end if;
  new.status := case when new.owner_id is null then 'Unassigned' else 'Assigned' end;
  return new;
end $$;

drop policy if exists invalid_leads_r on public.invalid_leads;
create policy invalid_leads_r on public.invalid_leads for select to authenticated
  using (private.is_manager() or private.is_marketing() or owner_id = private.my_id());
drop policy if exists invalid_leads_i on public.invalid_leads;
create policy invalid_leads_i on public.invalid_leads for insert to authenticated
  with check (private.can_assign_invalid() or owner_id = private.my_id());
drop policy if exists invalid_leads_u on public.invalid_leads;
create policy invalid_leads_u on public.invalid_leads for update to authenticated
  using (private.can_assign_invalid() or owner_id = private.my_id())
  with check (private.can_assign_invalid() or owner_id = private.my_id());

-- ------------------------------------------------------------------ Marketing elsewhere

-- every lead is visible to Marketing (the Leads page)
drop policy if exists leads_r on public.leads;
create policy leads_r on public.leads for select to authenticated
  using (private.is_manager() or private.is_marketing() or owner_id = private.my_id());

-- Marketing changes nothing in any module except invalid leads. Restrictive policies are ANDed
-- with the existing ones, so nothing else about who may write changes.
do $$
declare m private.crm_modules; t text;
begin
  for m in select * from private.crm_modules where tbl <> 'invalid_leads' loop
    execute format('drop policy if exists %I on public.%I', m.tbl || '_no_mkt_i', m.tbl);
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (not private.is_marketing())', m.tbl || '_no_mkt_i', m.tbl);
    execute format('drop policy if exists %I on public.%I', m.tbl || '_no_mkt_u', m.tbl);
    execute format('create policy %I on public.%I as restrictive for update to authenticated using (not private.is_marketing()) with check (not private.is_marketing())', m.tbl || '_no_mkt_u', m.tbl);
    execute format('drop policy if exists %I on public.%I', m.tbl || '_no_mkt_d', m.tbl);
    execute format('create policy %I on public.%I as restrictive for delete to authenticated using (not private.is_marketing())', m.tbl || '_no_mkt_d', m.tbl);
  end loop;
  -- line items and payments, and the old records table (readable as before, never writable)
  foreach t in array array['quote_items', 'proforma_items', 'invoice_items', 'invoice_payments'] loop
    execute format('drop policy if exists %I on public.%I', t || '_no_mkt', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (not private.is_marketing()) with check (not private.is_marketing())', t || '_no_mkt', t);
  end loop;
end $$;
drop policy if exists records_no_mkt_i on public.records;
create policy records_no_mkt_i on public.records as restrictive for insert to authenticated with check (not private.is_marketing());
drop policy if exists records_no_mkt_u on public.records;
create policy records_no_mkt_u on public.records as restrictive for update to authenticated using (not private.is_marketing()) with check (not private.is_marketing());

-- settings: Marketing (and any role other than Admin / Manager / Sales Rep) can't change them
create or replace function private.guard_app_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r text := private.my_role();
  old_doc jsonb := case when tg_op = 'UPDATE' then old.doc else '{}'::jsonb end;
  manager_keys text[] := array['pipelines', 'targets', 'scoring', 'assign'];
  merged jsonb; k text;
begin
  if auth.uid() is not null then
    if r is null then
      raise exception 'Not a member of this CRM' using errcode = '42501';
    elsif r = 'Manager' then
      merged := old_doc;
      for k in select unnest(manager_keys) loop
        if new.doc ? k then merged := merged || jsonb_build_object(k, new.doc -> k); end if;
      end loop;
      new.doc := merged;
    elsif r = 'Sales Rep' then
      merged := old_doc;   -- only the round-robin counters move when a rep's lead or case is auto-assigned
      if jsonb_typeof(old_doc -> 'assign') = 'object' and jsonb_typeof(new.doc -> 'assign') = 'object' then
        for k in select jsonb_object_keys(old_doc -> 'assign') loop
          if new.doc -> 'assign' -> k ? 'next' then
            merged := jsonb_set(merged, array['assign', k, 'next'], new.doc -> 'assign' -> k -> 'next');
          end if;
        end loop;
      end if;
      new.doc := merged;
    elsif r <> 'Admin' then
      new.doc := old_doc;
    end if;
  end if;
  new.doc := new.doc || jsonb_build_object(
    'users', coalesce((select jsonb_agg(m.name order by m.created_at) from public.members m where m.active), '[]'::jsonb),
    'roles', coalesce((select jsonb_object_agg(m.name, m.role) from public.members m where m.active), '{}'::jsonb),
    'profiles', coalesce((select jsonb_object_agg(m.name, jsonb_build_object('languages', to_jsonb(m.languages), 'states', to_jsonb(m.states)))
                          from public.members m where m.active), '{}'::jsonb));
  return new;
end $$;
