-- 0014: Invalid Leads, a separate queue for Sheet leads whose phone number or postcode failed
-- validation (the Sheet's "invalid data lead" tab).
--
-- A table of its own, not a kind of lead: these rows never appear in Leads, its counts,
-- duplicate checks or Auto-assign, and they have extra fields (what the Sheet sent, why it
-- failed, who assigned it and when).
--
--   * phone_number, post_code, raw_created_time, source_id and reasons are kept exactly as the
--     Sheet sent them and can't be changed afterwards. Corrections go in phone / zip.
--   * source_id is the Sheet's stable lead id. It is unique, so a repeated import can never
--     create a copy and never overwrites what was saved in the CRM (the import only inserts).
--   * status follows the owner: Unassigned with no owner, Assigned with one. When the owner
--     changes, the database records who assigned it and when, and adds a history entry.
--   * Only Admins and Managers see the whole queue and assign. A Sales Rep sees only the
--     invalid leads assigned to them, can edit the correction fields, and can't reassign.
--   * Only Admins delete (as everywhere since 0013). Rows are created only by the import.

create table if not exists public.invalid_leads (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  source_id text not null unique check (btrim(source_id) <> ''),
  full_name text, email text, ad_name text, city text, state text,
  phone_number text, post_code text,           -- as received, never changed
  raw_created_time text, lead_created_at timestamp,
  reasons text,                                -- e.g. "Invalid phone number; Missing postcode"
  phone text, zip text,                        -- corrected values
  status text not null default 'Unassigned' check (status in ('Unassigned', 'Assigned')),
  assigned_by text, assigned_at timestamp,
  description text,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);
create index if not exists invalid_leads_owner on public.invalid_leads (owner_id);
create index if not exists invalid_leads_status on public.invalid_leads (status);

insert into private.crm_modules (col, tbl, owned, manager_only, parent_keys, parent_cols, items_tbl, items_fk, has_payments, load_order, ts_cols)
values ('invalidleads', 'invalid_leads', true, false, null, null, null, null, false, 20,
        '{lead_created_at,assigned_at,created_at,updated_at}')
on conflict (col) do nothing;

-- keeps the received values, sets status, and records each assignment
create or replace function private.guard_invalid_lead() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text := coalesce(private.member_name(auth.uid()), 'Sheet sync');
begin
  if tg_op = 'UPDATE' then
    new.source_id := old.source_id; new.phone_number := old.phone_number; new.post_code := old.post_code;
    new.raw_created_time := old.raw_created_time; new.lead_created_at := old.lead_created_at;
    new.reasons := old.reasons; new.created_at := old.created_at;
  end if;
  if tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id then
    if new.owner_id is not null and not exists (select 1 from public.members m where m.user_id = new.owner_id and m.active) then
      raise exception 'Invalid leads can only be assigned to an active user' using errcode = '23514';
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

drop trigger if exists guard on public.invalid_leads;
create trigger guard before insert or update on public.invalid_leads for each row execute function private.guard_invalid_lead();
drop trigger if exists touch on public.invalid_leads;
create trigger touch before insert or update on public.invalid_leads for each row execute function private.touch_row();
drop trigger if exists drop_history on public.invalid_leads;
create trigger drop_history after delete on public.invalid_leads for each row execute function private.drop_history('invalidleads');

alter table public.invalid_leads enable row level security;
revoke all on public.invalid_leads from anon, authenticated;
grant select, insert, update, delete on public.invalid_leads to authenticated;
drop policy if exists invalid_leads_r on public.invalid_leads;
create policy invalid_leads_r on public.invalid_leads for select to authenticated
  using (private.is_manager() or owner_id = private.my_id());
drop policy if exists invalid_leads_i on public.invalid_leads;
create policy invalid_leads_i on public.invalid_leads for insert to authenticated
  with check (private.is_manager());
drop policy if exists invalid_leads_u on public.invalid_leads;
create policy invalid_leads_u on public.invalid_leads for update to authenticated
  using (private.is_manager() or owner_id = private.my_id())
  with check (private.is_manager() or owner_id = private.my_id());
drop policy if exists invalid_leads_d on public.invalid_leads;
create policy invalid_leads_d on public.invalid_leads for delete to authenticated
  using (private.is_admin());

do $$
begin
  alter publication supabase_realtime add table public.invalid_leads;
exception when duplicate_object then null;
end $$;

