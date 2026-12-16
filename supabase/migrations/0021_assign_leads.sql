-- 0021: "Auto-assign today's leads" for Marketing (as well as Admins and Managers).
--
-- Marketing can't change leads (0015: restrictive *_no_mkt_* rules). Rather than open up lead
-- editing, this adds one narrow action, public.assign_leads, that only hands unowned leads to
-- Sales Reps:
--   * callers: active Admin, Manager or Marketing members; anyone else is refused;
--   * each lead must have no owner yet; a lead that already has one is skipped, never taken over;
--   * the new owner must be an active Sales Rep;
--   * only owner_id changes on the lead, plus the owner of the lead's follow-up tasks that have
--     no owner yet (the app's auto-assign moves those with the lead too);
--   * each assignment adds a line to the lead's timeline.
-- Nothing is deleted. Admins and Managers keep assigning the way they did before; the app uses
-- this action for Marketing. Safe to run more than once.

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

    -- client_id null: every open page reloads the lead, including the one that saved it last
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

revoke all on function public.assign_leads(jsonb) from public, anon;
grant execute on function public.assign_leads(jsonb) to authenticated;
