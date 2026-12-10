-- Hexigo CRM — database schema for Supabase.
--
-- Run with `npm run db:migrate` (uses SUPABASE_DB_URL from .env), or paste into
-- the Supabase SQL Editor. Safe to run more than once.
--
-- Model
--   public.members  one row per person who can sign in (auth.users), with their
--                   CRM name and role. The only source of truth for the team.
--   public.records  every CRM record as a JSON document, keyed by collection
--                   ("leads", "deals", …, "config") and id. This is the shape the
--                   CRM engine already reads and writes.
--   storage bucket  "attachments" (private).
--
-- Access rules (the CRM's own role table, enforced here):
--   Admin     everything; the only role that changes company details, custom
--             fields, users and roles.
--   Manager   sees and edits everyone's records; automation, templates, web
--             forms, pipelines, targets, scoring and assignment rules.
--   Sales Rep sees and edits only the records they own in the "owned" modules
--             (leads, contacts, accounts, deals, quotes, proformas, invoices,
--             cases, tasks, meetings, calls) and notes/files on those records;
--             reads everything else; cannot change automation or templates.
-- People who are removed (active = false) or still have a temporary password
-- (must_change = true) get no data at all.

create schema if not exists private;

-- ------------------------------------------------------------------ tables

create table if not exists public.members (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  name        text not null unique check (length(btrim(name)) between 1 and 80),
  email       text not null,
  role        text not null default 'Sales Rep' check (role in ('Admin', 'Manager', 'Sales Rep')),
  active      boolean not null default true,
  must_change boolean not null default false,
  created_at  timestamptz not null default now()
);

create table if not exists public.records (
  col        text not null check (col ~ '^[A-Za-z0-9_-]{1,64}$'),
  id         text not null check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  doc        jsonb not null default '{}'::jsonb check (jsonb_typeof(doc) = 'object'),
  owner      text generated always as (doc ->> 'owner') stored,
  client_id  text,                                  -- browser tab that made the change (skips its own echo)
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (col, id)
);
create index if not exists records_col_owner_idx on public.records (col, owner);

-- ------------------------------------------------------------------ helpers (not exposed through the API)

create or replace function private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.members m
  where m.user_id = auth.uid() and m.active and not m.must_change
$$;

create or replace function private.my_name() returns text
language sql stable security definer set search_path = '' as $$
  select m.name from public.members m
  where m.user_id = auth.uid() and m.active and not m.must_change
$$;

-- modules whose records belong to one person
create or replace function private.owned(c text) returns boolean
language sql immutable set search_path = '' as $$
  select c = any (array['leads','contacts','accounts','deals','quotes','proformas','invoices','cases','tasks','meetings','calls'])
$$;

-- collections only Managers and Admins may change
create or replace function private.manager_only(c text) returns boolean
language sql immutable set search_path = '' as $$
  select c = any (array['workflows','templates','webforms'])
$$;

create or replace function private.can_see(c text, own text, d jsonb, r text, me text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if r is null then return false; end if;
  if r in ('Admin', 'Manager') then return true; end if;
  if c in ('notes', 'attachments') then
    -- notes and files follow the record they are attached to
    if own = me then return true; end if;
    if d ->> 'module' is null or not private.owned(d ->> 'module') then return true; end if;
    return exists (select 1 from public.records p
                   where p.col = d ->> 'module' and p.id = d ->> 'recordId' and p.owner = me);
  end if;
  if private.owned(c) then return own = me; end if;
  return true;
end $$;

grant usage on schema private to authenticated;
grant execute on all functions in schema private to authenticated;
revoke all on schema private from anon;

-- ------------------------------------------------------------------ row level security

alter table public.members enable row level security;
alter table public.records enable row level security;
revoke all on public.members, public.records from anon;
grant select on public.members to authenticated;                       -- writes go through the server only
grant select, insert, update, delete on public.records to authenticated;

drop policy if exists members_read on public.members;
create policy members_read on public.members for select to authenticated
  using (user_id = (select auth.uid()) or (select private.my_role()) is not null);

drop policy if exists records_read on public.records;
create policy records_read on public.records for select to authenticated
  using (private.can_see(col, owner, doc, (select private.my_role()), (select private.my_name())));

drop policy if exists records_insert on public.records;
create policy records_insert on public.records for insert to authenticated
  with check (
    (select private.my_role()) is not null
    and ((select private.my_role()) in ('Admin', 'Manager') or not private.manager_only(col))
  );

drop policy if exists records_update on public.records;
create policy records_update on public.records for update to authenticated
  using (
    private.can_see(col, owner, doc, (select private.my_role()), (select private.my_name()))
    and ((select private.my_role()) in ('Admin', 'Manager') or not private.manager_only(col))
  )
  with check (
    (select private.my_role()) is not null
    and ((select private.my_role()) in ('Admin', 'Manager') or not private.manager_only(col))
  );

drop policy if exists records_delete on public.records;
create policy records_delete on public.records for delete to authenticated
  using (
    col <> 'config'
    and private.can_see(col, owner, doc, (select private.my_role()), (select private.my_name()))
    and ((select private.my_role()) in ('Admin', 'Manager') or not private.manager_only(col))
  );

-- ------------------------------------------------------------------ triggers

create or replace function private.touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records
  for each row execute function private.touch();

-- The settings document: which fields each role may change, and the team list
-- (users, roles), which always comes from public.members.
create or replace function private.guard_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r   text := private.my_role();
  old_doc jsonb := case when tg_op = 'UPDATE' then old.doc else '{}'::jsonb end;
  manager_keys text[] := array['pipelines', 'targets', 'scoring', 'assign'];
  merged jsonb;
  k text;
begin
  if new.col <> 'config' or new.id <> 'settings' then return new; end if;

  if auth.uid() is not null then            -- a signed-in person (not the server or SQL editor)
    if r is null then
      raise exception 'Not a member of this CRM' using errcode = '42501';
    elsif r = 'Manager' then
      merged := old_doc;
      for k in select unnest(manager_keys) loop
        if new.doc ? k then merged := merged || jsonb_build_object(k, new.doc -> k); end if;
      end loop;
      new.doc := merged;
    elsif r = 'Sales Rep' then
      -- only the round-robin counters move when a rep's new lead or case is auto-assigned
      merged := old_doc;
      if jsonb_typeof(old_doc -> 'assign') = 'object' and jsonb_typeof(new.doc -> 'assign') = 'object' then
        for k in select jsonb_object_keys(old_doc -> 'assign') loop
          if new.doc -> 'assign' -> k ? 'next' then
            merged := jsonb_set(merged, array['assign', k, 'next'], new.doc -> 'assign' -> k -> 'next');
          end if;
        end loop;
      end if;
      new.doc := merged;
    end if;                                  -- Admin: as sent
  end if;

  new.doc := new.doc || jsonb_build_object(
    'users', coalesce((select jsonb_agg(m.name order by m.created_at) from public.members m where m.active), '[]'::jsonb),
    'roles', coalesce((select jsonb_object_agg(m.name, m.role) from public.members m where m.active), '{}'::jsonb)
  );
  return new;
end $$;

drop trigger if exists records_guard_settings on public.records;
create trigger records_guard_settings before insert or update on public.records
  for each row when (new.col = 'config') execute function private.guard_settings();

-- When the team changes, refresh the settings document so every open CRM sees it.
create or replace function private.members_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.records set doc = doc, client_id = null where col = 'config' and id = 'settings';
  return null;
end $$;

drop trigger if exists members_sync_settings on public.members;
create trigger members_sync_settings after insert or update or delete on public.members
  for each statement execute function private.members_changed();

-- ------------------------------------------------------------------ live updates

do $$ begin
  alter publication supabase_realtime add table public.records;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.members;   -- a page notices when its own access changes
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------------ files

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 20971520, array[
  'application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml',
  'text/csv', 'text/plain', 'text/markdown', 'application/json', 'video/mp4', 'video/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists attachments_read on storage.objects;
create policy attachments_read on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (select private.my_role()) is not null);
drop policy if exists attachments_add on storage.objects;
create policy attachments_add on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (select private.my_role()) is not null);
drop policy if exists attachments_remove on storage.objects;
create policy attachments_remove on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and (select private.my_role()) is not null);
