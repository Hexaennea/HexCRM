-- Security hardening (audit of 2026-12-09).
--
--  * One rule for who may write what (private.may_write), used by insert, update and delete:
--      - only the CRM's own collections can be written;
--      - Sales Reps can't change products, campaigns, automation, templates or web forms,
--        only their own records and reports, and notes/files only on records they can see;
--      - Managers and Sales Reps only write the settings document in "config"
--        (and private.guard_settings decides which parts of it).
--  * Quote, proforma, invoice and case numbers are unique across everyone's records.
--  * Line items can't have negative quantities or prices.
--  * Files: a Sales Rep reads only files they uploaded or that belong to records they can
--    see, and deletes only their own uploads. SVG uploads are no longer accepted.
--  * public.setup_claims: makes sure first-run setup can only ever create one admin.

-- ------------------------------------------------------------------ who may write what

create or replace function private.parent_visible(d jsonb, me text) returns boolean
language sql stable security definer set search_path = '' as $$
  select d ->> 'module' is null
      or not private.owned(d ->> 'module')
      or exists (select 1 from public.records p
                 where p.col = d ->> 'module' and p.id = d ->> 'recordId' and p.owner = me)
$$;

create or replace function private.may_write(c text, rid text, own text, d jsonb) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  r  text := private.my_role();
  me text := private.my_name();
begin
  if r is null then return false; end if;
  if not (c = any (array['leads','contacts','accounts','deals','tasks','meetings','calls','products','quotes',
                         'proformas','invoices','campaigns','cases','notes','workflows','reports','templates',
                         'attachments','webforms','config'])) then
    return false;
  end if;
  if r = 'Admin' then return true; end if;
  if c = 'config' then return rid = 'settings'; end if;
  if r = 'Manager' then return true; end if;
  -- Sales Rep
  if c = any (array['workflows','templates','webforms','products','campaigns']) then return false; end if;
  if private.owned(c) or c = 'reports' then return own = me; end if;
  if c in ('notes', 'attachments') then return private.parent_visible(d, me); end if;
  return true;
end $$;

grant execute on function private.parent_visible(jsonb, text), private.may_write(text, text, text, jsonb) to authenticated;

drop policy if exists records_insert on public.records;
create policy records_insert on public.records for insert to authenticated
  with check (private.may_write(col, id, owner, doc));

drop policy if exists records_update on public.records;
create policy records_update on public.records for update to authenticated
  using (private.can_see(col, owner, doc, (select private.my_role()), (select private.my_name()))
         and private.may_write(col, id, owner, doc))
  with check (private.may_write(col, id, owner, doc));

drop policy if exists records_delete on public.records;
create policy records_delete on public.records for delete to authenticated
  using (col <> 'config'
         and private.can_see(col, owner, doc, (select private.my_role()), (select private.my_name()))
         and private.may_write(col, id, owner, doc));

-- ------------------------------------------------------------------ document numbers and line items

create or replace function private.check_docs() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  num    text := new.doc ->> 'number';
  prefix text;
  top    int;
  it     jsonb;
begin
  -- line items: no negative quantities or prices
  if new.col in ('quotes', 'proformas', 'invoices') and jsonb_typeof(new.doc -> 'items') = 'array' then
    for it in select * from jsonb_array_elements(new.doc -> 'items') loop
      if coalesce(it ->> 'qty', '') ~ '^\s*-\s*0*\.?0*[1-9]' or coalesce(it ->> 'price', '') ~ '^\s*-\s*0*\.?0*[1-9]' then
        raise exception 'Quantities and prices can''t be negative.' using errcode = '23514';
      end if;
    end loop;
  end if;

  -- unique numbers: a copy of someone else's number (e.g. two reps who each only see their
  -- own invoices) gets the next free one
  if num is not null and num <> '' then
    perform pg_advisory_xact_lock(hashtext('hexigo-number:' || new.col));
    if exists (select 1 from public.records r
               where r.col = new.col and r.id <> new.id and r.doc ->> 'number' = num) then
      prefix := coalesce(substring(num from '^(.*?)[0-9]+$'), case new.col
        when 'quotes' then 'Q-' when 'proformas' then 'PI-' when 'invoices' then 'INV-' else 'CS-' end);
      select greatest(1000, coalesce(max(substring(r.doc ->> 'number' from '([0-9]+)$')::int), 1000)) into top
        from public.records r
        where r.col = new.col and r.doc ->> 'number' like prefix || '%' and r.doc ->> 'number' ~ '[0-9]{1,9}$';
      new.doc := jsonb_set(new.doc, '{number}', to_jsonb(prefix || (top + 1)));
      new.client_id := null;               -- so the browser that saved it receives the new number
    end if;
  end if;
  return new;
end $$;

drop trigger if exists records_check_docs on public.records;
create trigger records_check_docs before insert or update on public.records
  for each row when (new.col in ('quotes', 'proformas', 'invoices', 'cases')) execute function private.check_docs();

create unique index if not exists records_unique_number on public.records (col, (doc ->> 'number'))
  where col in ('quotes', 'proformas', 'invoices', 'cases') and doc ? 'number' and doc ->> 'number' <> '';

-- ------------------------------------------------------------------ files

update storage.buckets set allowed_mime_types = array[
  'application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp',
  'text/csv', 'text/plain', 'text/markdown', 'application/json', 'video/mp4', 'video/webm']
where id = 'attachments';

drop policy if exists attachments_read on storage.objects;
create policy attachments_read on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (
    (select private.my_role()) in ('Admin', 'Manager')
    or ((select private.my_role()) is not null and (
          owner_id = (select auth.uid())::text
          -- a file record this person can see (records' own row rules apply here)
          or exists (select 1 from public.records r where r.col = 'attachments' and r.doc ->> 'assetId' = name)))));

drop policy if exists attachments_add on storage.objects;
create policy attachments_add on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (select private.my_role()) is not null);

drop policy if exists attachments_remove on storage.objects;
create policy attachments_remove on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and (
    (select private.my_role()) in ('Admin', 'Manager')
    or ((select private.my_role()) is not null and owner_id = (select auth.uid())::text)));

-- ------------------------------------------------------------------ first-run setup

create table if not exists public.setup_claims (
  id         int primary key check (id = 1),
  claimed_at timestamptz not null default now()
);
alter table public.setup_claims enable row level security;   -- no policies: only the server's secret key
revoke all on public.setup_claims from anon, authenticated;
