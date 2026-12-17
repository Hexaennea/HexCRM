-- 0022: an invalid lead that is assigned to a Sales Rep moves to Leads.
--
-- When Marketing or an Admin assigns an invalid lead (from any screen), the database creates a
-- lead owned by that rep, in the same save:
--   name, email, city, ad name and lead created time as received; phone and postcode from the
--   corrected fields when someone filled them in, otherwise as received (without Meta's p: / z:);
--   state only when it is a real state (not the Sheet's "Invalid PIN" note); Lead Source
--   "Social Media", status "Not Contacted"; Meta Lead ID = the Sheet's source lead id;
--   Description says it came from Invalid Leads and why, so the rep knows to check the number.
-- If a lead with that Meta Lead ID already exists it is linked instead of copied (and given the rep
-- as owner only if it has none).
--
-- Nothing is deleted: the invalid lead stays as the record of what the Sheet sent, linked to the
-- new lead (invalid_leads.lead_id), and the app hides moved ones from the Invalid Leads queue.
-- Once moved, it is reassigned from the Leads page, not here.
-- Invalid leads that were already assigned before this migration are moved now, the same way.
-- Safe to run more than once.

alter table public.invalid_leads add column if not exists lead_id text references public.leads (id) on delete set null;
create index if not exists invalid_leads_lead_id on public.invalid_leads (lead_id);

create or replace function private.invalid_to_lead(i public.invalid_leads, who text)
returns text
language plpgsql security definer set search_path = '' as $$
declare lid text; now_local timestamp(0) := (now() at time zone 'Asia/Kolkata')::timestamp(0);
begin
  select l.id into lid from public.leads l where l.meta_lead_id = i.source_id limit 1;
  if lid is not null then
    update public.leads set owner_id = i.owner_id, client_id = null where id = lid and owner_id is null;
    return lid;
  end if;
  lid := 'lea' || substr(md5('invalid:' || i.source_id), 1, 10);
  insert into public.leads (id, owner_id, full_name, phone, email, city, state, zip, country, ad_name,
                            lead_created_at, lead_source, lead_status, meta_lead_id, description,
                            created_at, updated_at, extra, client_id)
  values (lid, i.owner_id, i.full_name,
          coalesce(nullif(btrim(i.phone), ''), nullif(regexp_replace(btrim(coalesce(i.phone_number, '')), '^p:\s*', '', 'i'), '')),
          i.email, i.city,
          case when coalesce(i.state, '') ~* '^(invalid pin|lookup failed|multiple states|not found)?$' then null else i.state end,
          coalesce(nullif(btrim(i.zip), ''), nullif(regexp_replace(btrim(coalesce(i.post_code, '')), '^z:\s*', '', 'i'), '')),
          'India', i.ad_name, i.lead_created_at, 'Social Media', 'Not Contacted', i.source_id,
          'From Invalid Leads: ' || coalesce(i.reasons, 'failed the Sheet''s validation') || '. Check the phone number and postcode.',
          now_local, now_local, '{}', null)
  on conflict (id) do nothing;
  insert into public.record_history (module, record_id, at, by, msg)
  values ('leads', lid, now_local, coalesce(who, 'Invalid Leads'),
          'Moved from Invalid Leads, assigned to ' || coalesce(private.member_name(i.owner_id), 'a Sales Rep'));
  return lid;
end $$;
revoke all on function private.invalid_to_lead(public.invalid_leads, text) from public, anon, authenticated;

-- runs after "guard" (which checks who may assign and to whom) and before "touch"
create or replace function private.move_invalid_lead()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- a new row comes from the import, unassigned. (The app's save of an existing row passes through
  -- here as an INSERT first and then becomes an UPDATE, so nothing is created at this step.)
  if tg_op = 'INSERT' then
    new.lead_id := null;
    return new;
  end if;
  if old.lead_id is not null then
    -- the lead was deleted (an Admin action): the foreign key clears the link
    if new.lead_id is null and not exists (select 1 from public.leads l where l.id = old.lead_id) then
      return new;
    end if;
    if new.owner_id is distinct from old.owner_id then
      raise exception 'This lead has moved to Leads: reassign it from the Leads page' using errcode = '23514';
    end if;
    new.lead_id := old.lead_id;             -- the link can't be changed from the app
    return new;
  end if;
  new.lead_id := null;
  if new.owner_id is not null and new.owner_id is distinct from old.owner_id then
    new.lead_id := private.invalid_to_lead(new, coalesce(new.assigned_by, private.member_name(auth.uid())));
  end if;
  return new;
end $$;

-- move the invalid leads that were assigned before this migration (before the trigger exists,
-- so the link written here is kept)
drop trigger if exists move_to_leads on public.invalid_leads;
update public.invalid_leads i set lead_id = private.invalid_to_lead(i, coalesce(i.assigned_by, 'Invalid Leads'))
 where i.owner_id is not null and i.lead_id is null;

create trigger move_to_leads before insert or update on public.invalid_leads
  for each row execute function private.move_invalid_lead();
