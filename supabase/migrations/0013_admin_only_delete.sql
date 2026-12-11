-- Only an Admin can delete records.
--
-- Before: Managers could delete anything and Sales Reps could delete what they own.
-- Now every module table's delete rule is "Admin only", with one exception: converting a lead
-- into a contact removes the lead, so the lead's owner (or a Manager) may delete a lead the app
-- has first marked "Converted".
-- Line items and payments are not affected: they are rewritten as part of saving their
-- quote / proforma / invoice, which the normal edit rules already cover.

create or replace function private.is_admin() returns boolean
language sql stable set search_path = '' as $$ select coalesce(private.my_role() = 'Admin', false) $$;
grant execute on function private.is_admin() to authenticated;

do $$
declare m private.crm_modules;
begin
  for m in select * from private.crm_modules loop
    execute format('drop policy if exists %I on public.%I', m.tbl || '_d', m.tbl);
    if m.tbl = 'leads' then
      execute format($p$create policy %I on public.%I for delete to authenticated using (
        private.is_admin()
        or (lead_status = 'Converted' and (private.is_manager() or owner_id = private.my_id())))$p$, m.tbl || '_d', m.tbl);
    else
      execute format('create policy %I on public.%I for delete to authenticated using (private.is_admin())', m.tbl || '_d', m.tbl);
    end if;
  end loop;
end $$;

-- the old single table (kept as a backup): Admin only as well
drop policy if exists records_delete on public.records;
create policy records_delete on public.records for delete to authenticated using (private.is_admin());

-- A delete the rules refuse now says so, instead of quietly removing nothing.
create or replace function public.crm_delete(p_col text, p_id text) returns void
language plpgsql security invoker set search_path = '' as $$
declare t text; n int;
begin
  if p_col = 'config' then raise exception 'Settings can''t be deleted' using errcode = '42501'; end if;
  select m.tbl into t from private.crm_modules m where m.col = p_col;
  if t is null then raise exception 'Unknown collection %', p_col using errcode = '22023'; end if;
  execute format('delete from public.%I where id = $1', t) using p_id;
  get diagnostics n = row_count;
  if n = 0 and not private.is_admin() then
    raise exception 'Only an Admin can delete records' using errcode = '42501';
  end if;
end $$;
