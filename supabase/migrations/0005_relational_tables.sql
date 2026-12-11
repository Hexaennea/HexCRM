-- HEX CRM — one table per module, linked with foreign keys.
--
-- Until now every record lived in public.records as a JSON document. This migration adds a
-- proper table for each module (typed columns, foreign keys, checks), child tables for line
-- items, payments and record history, row level security per table, and copies the existing
-- records across. public.records is left untouched as a backup.
--
-- The app keeps reading and writing whole records, so two functions translate:
--   public.crm_put(col, id, doc, client)  saves one record: columns, line items, payments,
--                                         new history entries — in one transaction
--   public.crm_docs(col, ids, from, n)    reads records back in the app's shape
--   public.crm_delete(col, id)            deletes one record (children follow)
-- They run with the caller's rights, so row level security applies as usual.
--
-- Field names: the app's camelCase keys map to snake_case columns (fullName → full_name).
-- Keys without a column (custom fields from Settings → Fields, anything new) are kept in the
-- row's "extra" jsonb, so nothing is ever lost. "owner" / "by" names map to members.user_id.
--
-- Safe to run more than once.

-- ------------------------------------------------------------------ helpers

create or replace function private.my_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id from public.members m
  where m.user_id = auth.uid() and m.active and not m.must_change
$$;

create or replace function private.is_member() returns boolean
language sql stable set search_path = '' as $$ select private.my_id() is not null $$;

create or replace function private.is_manager() returns boolean
language sql stable set search_path = '' as $$ select coalesce(private.my_role() in ('Admin', 'Manager'), false) $$;

create or replace function private.member_id(n text) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id from public.members m where m.name = nullif(btrim(n), '') limit 1
$$;

create or replace function private.member_name(u uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.name from public.members m where m.user_id = u
$$;

create or replace function private.camel_to_snake(k text) returns text
language sql immutable set search_path = '' as $$ select lower(regexp_replace(k, '([A-Z])', '_\1', 'g')) $$;

create or replace function private.snake_to_camel(k text) returns text
language sql immutable set search_path = '' as $$
  select string_agg(case when i = 1 then p else initcap(p) end, '' order by i)
  from unnest(string_to_array(k, '_')) with ordinality as t(p, i)
$$;

create or replace function private.ts_or_null(v text) returns timestamp
language plpgsql immutable set search_path = '' as $$
begin
  return nullif(btrim(v), '')::timestamp;
exception when others then return null;
end $$;

-- ------------------------------------------------------------------ module tables
-- Common to every module table: id, owner, the app's created/updated times, extra (custom
-- fields), client_id (browser tab that saved it), updated_by and db_updated_at (set by the db).

create table if not exists public.products (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  name text not null check (btrim(name) <> ''),
  code text, category text, unit_price numeric check (unit_price >= 0), tax_pct numeric check (tax_pct between 0 and 100),
  qty_in_stock numeric, manufacturer text, active boolean default true, description text,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.campaigns (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  name text not null check (btrim(name) <> ''),
  type text, status text, start_date date, end_date date,
  expected_revenue numeric, budgeted_cost numeric, actual_cost numeric, expected_response numeric, num_sent numeric,
  description text,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.web_forms (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  name text not null check (btrim(name) <> ''),
  fields text[] default '{}', required text[] default '{}',
  source text, campaign_id text references public.campaigns (id) on delete set null, button text, thanks text,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.accounts (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  name text not null check (btrim(name) <> ''),
  website text, phone text, industry text, type text, rating text, employees numeric, annual_revenue numeric,
  ownership text, gstin text, street text, city text, state text, zip text, country text, description text,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.contacts (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  first_name text, last_name text,
  account_id text references public.accounts (id) on delete set null,
  title text, department text, email text, phone text, mobile text, phones text[], lead_source text,
  street text, city text, state text, zip text, country text, description text,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.leads (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  full_name text, company text, title text, phone text, mobile text, phones text[], email text, website text,
  product_id text references public.products (id) on delete set null,
  lead_source text, ad_name text, lead_created_at timestamp, lead_status text, nfd timestamp,
  call_attempts integer check (call_attempts >= 0), trucks numeric, devices numeric, rating text, annual_revenue numeric,
  campaign_id text references public.campaigns (id) on delete set null,
  web_form_id text references public.web_forms (id) on delete set null,
  meta_lead_id text,
  street text, city text, state text, zip text, country text, description text,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.deals (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  name text not null check (btrim(name) <> ''),
  amount numeric, account_id text references public.accounts (id) on delete set null,
  closing_date date, contact_id text references public.contacts (id) on delete set null,
  stage text, pipeline_id text, probability numeric check (probability between 0 and 100), type text, lead_source text,
  expected_revenue numeric, campaign_id text references public.campaigns (id) on delete set null,
  next_step text, description text,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.quotes (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  subject text not null check (btrim(subject) <> ''),
  number text, stage text, valid_until date,
  deal_id text references public.deals (id) on delete set null,
  account_id text references public.accounts (id) on delete set null,
  contact_id text references public.contacts (id) on delete set null,
  terms text, tax_pct numeric, discount numeric, disc_type text, adjustment numeric, no_gst boolean,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.proformas (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  subject text not null check (btrim(subject) <> ''),
  number text, status text, pi_date date, valid_until date,
  account_id text references public.accounts (id) on delete set null,
  lead_id text references public.leads (id) on delete set null,
  contact_id text references public.contacts (id) on delete set null,
  deal_id text references public.deals (id) on delete set null,
  terms text, tax_pct numeric, discount numeric, disc_type text, adjustment numeric, no_gst boolean,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.invoices (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  subject text not null check (btrim(subject) <> ''),
  number text, status text, invoice_date date, due_date date,
  quote_id text references public.quotes (id) on delete set null,
  proforma_id text references public.proformas (id) on delete set null,
  deal_id text references public.deals (id) on delete set null,
  account_id text references public.accounts (id) on delete set null,
  contact_id text references public.contacts (id) on delete set null,
  terms text, tax_pct numeric, discount numeric, disc_type text, adjustment numeric, no_gst boolean,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.cases (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  subject text not null check (btrim(subject) <> ''),
  number text, status text, priority text, origin text, type text,
  account_id text references public.accounts (id) on delete set null,
  contact_id text references public.contacts (id) on delete set null,
  product_id text references public.products (id) on delete set null,
  description text, solution text,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

-- activities: "related to" is one of these links (at most one set)
create table if not exists public.tasks (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  subject text not null check (btrim(subject) <> ''),
  due_date date, reminder timestamp, priority text, status text, description text,
  lead_id text references public.leads (id) on delete set null,
  contact_id text references public.contacts (id) on delete set null,
  account_id text references public.accounts (id) on delete set null,
  deal_id text references public.deals (id) on delete set null,
  campaign_id text references public.campaigns (id) on delete set null,
  case_id text references public.cases (id) on delete set null,
  check (num_nonnulls(lead_id, contact_id, account_id, deal_id, campaign_id, case_id) <= 1),
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.meetings (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  title text not null check (btrim(title) <> ''),
  start timestamp, "end" timestamp, location text, participants text, description text,
  lead_id text references public.leads (id) on delete set null,
  contact_id text references public.contacts (id) on delete set null,
  account_id text references public.accounts (id) on delete set null,
  deal_id text references public.deals (id) on delete set null,
  campaign_id text references public.campaigns (id) on delete set null,
  case_id text references public.cases (id) on delete set null,
  check (num_nonnulls(lead_id, contact_id, account_id, deal_id, campaign_id, case_id) <= 1),
  check ("end" is null or start is null or "end" >= start),
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.calls (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  subject text not null check (btrim(subject) <> ''),
  call_type text, call_start timestamp, duration numeric check (duration >= 0), purpose text, result text, description text,
  lead_id text references public.leads (id) on delete set null,
  contact_id text references public.contacts (id) on delete set null,
  account_id text references public.accounts (id) on delete set null,
  deal_id text references public.deals (id) on delete set null,
  campaign_id text references public.campaigns (id) on delete set null,
  case_id text references public.cases (id) on delete set null,
  check (num_nonnulls(lead_id, contact_id, account_id, deal_id, campaign_id, case_id) <= 1),
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

-- notes and files: attached to exactly one record of any module
create table if not exists public.notes (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  author_id uuid references public.members (user_id) on delete set null,
  text text, at timestamp,
  lead_id text references public.leads (id) on delete cascade,
  contact_id text references public.contacts (id) on delete cascade,
  account_id text references public.accounts (id) on delete cascade,
  deal_id text references public.deals (id) on delete cascade,
  task_id text references public.tasks (id) on delete cascade,
  meeting_id text references public.meetings (id) on delete cascade,
  call_id text references public.calls (id) on delete cascade,
  product_id text references public.products (id) on delete cascade,
  quote_id text references public.quotes (id) on delete cascade,
  proforma_id text references public.proformas (id) on delete cascade,
  invoice_id text references public.invoices (id) on delete cascade,
  campaign_id text references public.campaigns (id) on delete cascade,
  case_id text references public.cases (id) on delete cascade,
  check (num_nonnulls(lead_id, contact_id, account_id, deal_id, task_id, meeting_id, call_id, product_id,
                      quote_id, proforma_id, invoice_id, campaign_id, case_id) <= 1),
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.attachments (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  author_id uuid references public.members (user_id) on delete set null,
  name text, size numeric, type text, asset_id text, at timestamp,
  lead_id text references public.leads (id) on delete cascade,
  contact_id text references public.contacts (id) on delete cascade,
  account_id text references public.accounts (id) on delete cascade,
  deal_id text references public.deals (id) on delete cascade,
  task_id text references public.tasks (id) on delete cascade,
  meeting_id text references public.meetings (id) on delete cascade,
  call_id text references public.calls (id) on delete cascade,
  product_id text references public.products (id) on delete cascade,
  quote_id text references public.quotes (id) on delete cascade,
  proforma_id text references public.proformas (id) on delete cascade,
  invoice_id text references public.invoices (id) on delete cascade,
  campaign_id text references public.campaigns (id) on delete cascade,
  case_id text references public.cases (id) on delete cascade,
  check (num_nonnulls(lead_id, contact_id, account_id, deal_id, task_id, meeting_id, call_id, product_id,
                      quote_id, proforma_id, invoice_id, campaign_id, case_id) <= 1),
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

-- automation and content
create table if not exists public.workflows (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  name text not null check (btrim(name) <> ''),
  module text, trigger text, active boolean default true, condition jsonb, actions jsonb,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.reports (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  name text not null check (btrim(name) <> ''),
  module text, group_by text, measure text, filter jsonb,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

create table if not exists public.templates (
  id text primary key check (id ~ '^[A-Za-z0-9_.-]{1,128}$'),
  owner_id uuid references public.members (user_id) on delete set null,
  name text not null check (btrim(name) <> ''),
  channel text, category text, subject text, body text,
  created_at timestamp, updated_at timestamp, extra jsonb not null default '{}',
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

-- company settings, pipelines, targets, scoring, assignment, custom fields: one document
create table if not exists public.app_settings (
  id text primary key check (id = 'settings'),
  doc jsonb not null default '{}' check (jsonb_typeof(doc) = 'object'),
  client_id text, updated_by uuid, db_updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ child tables

create table if not exists public.quote_items (
  id bigint generated always as identity primary key,
  quote_id text not null references public.quotes (id) on delete cascade,
  position int not null default 0,
  product_id text references public.products (id) on delete set null,
  name text, note text, qty numeric check (qty >= 0), price numeric check (price >= 0),
  discount numeric, disc_type text, extra jsonb not null default '{}'
);
create table if not exists public.proforma_items (
  id bigint generated always as identity primary key,
  proforma_id text not null references public.proformas (id) on delete cascade,
  position int not null default 0,
  product_id text references public.products (id) on delete set null,
  name text, note text, qty numeric check (qty >= 0), price numeric check (price >= 0),
  discount numeric, disc_type text, extra jsonb not null default '{}'
);
create table if not exists public.invoice_items (
  id bigint generated always as identity primary key,
  invoice_id text not null references public.invoices (id) on delete cascade,
  position int not null default 0,
  product_id text references public.products (id) on delete set null,
  name text, note text, qty numeric check (qty >= 0), price numeric check (price >= 0),
  discount numeric, disc_type text, extra jsonb not null default '{}'
);
create table if not exists public.invoice_payments (
  id bigint generated always as identity primary key,
  invoice_id text not null references public.invoices (id) on delete cascade,
  position int not null default 0,
  amount numeric not null check (amount > 0), date date, mode text, ref text,
  author_id uuid references public.members (user_id) on delete set null, at timestamp,
  extra jsonb not null default '{}'
);
-- record history (the timeline): append-only; removed with its record
create table if not exists public.record_history (
  id bigint generated always as identity primary key,
  module text not null, record_id text not null,
  at timestamp, by text, msg text
);

-- ------------------------------------------------------------------ indexes

create index if not exists quote_items_parent on public.quote_items (quote_id, position);
create index if not exists proforma_items_parent on public.proforma_items (proforma_id, position);
create index if not exists invoice_items_parent on public.invoice_items (invoice_id, position);
create index if not exists invoice_payments_parent on public.invoice_payments (invoice_id, position);
create index if not exists record_history_parent on public.record_history (module, record_id, at);
create unique index if not exists quotes_number on public.quotes (number) where number is not null and number <> '';
create unique index if not exists proformas_number on public.proformas (number) where number is not null and number <> '';
create unique index if not exists invoices_number on public.invoices (number) where number is not null and number <> '';
create unique index if not exists cases_number on public.cases (number) where number is not null and number <> '';
create unique index if not exists leads_meta_id on public.leads (meta_lead_id) where meta_lead_id is not null;

do $$
declare t text; c text;
begin
  -- owner on every owned table, every foreign key column
  for t, c in
    select cl.relname, a.attname
    from pg_constraint k
    join pg_class cl on cl.oid = k.conrelid
    join pg_namespace n on n.oid = cl.relnamespace and n.nspname = 'public'
    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    where k.contype = 'f' and array_length(k.conkey, 1) = 1
      and cl.relname in ('products','campaigns','web_forms','accounts','contacts','leads','deals','quotes','proformas',
                         'invoices','cases','tasks','meetings','calls','notes','attachments','reports','templates')
  loop
    execute format('create index if not exists %I on public.%I (%I)', t || '_' || c, t, c);
  end loop;
end $$;

-- ------------------------------------------------------------------ the module registry

create table if not exists private.crm_modules (
  col          text primary key,   -- the app's collection name
  tbl          text not null,      -- table in public
  owned        boolean not null,   -- Sales Reps see only their own
  manager_only boolean not null,   -- only Managers / Admins change it
  parent_keys  text[],             -- doc keys naming the record it's attached to
  parent_cols  text[],             -- columns holding that link (one per module)
  items_tbl    text, items_fk text,
  has_payments boolean not null default false,
  load_order   int not null
);
grant select on private.crm_modules to authenticated;

insert into private.crm_modules (col, tbl, owned, manager_only, parent_keys, parent_cols, items_tbl, items_fk, has_payments, load_order) values
  ('products',    'products',    false, true,  null, null, null, null, false, 1),
  ('campaigns',   'campaigns',   false, true,  null, null, null, null, false, 2),
  ('webforms',    'web_forms',   false, true,  null, null, null, null, false, 3),
  ('accounts',    'accounts',    true,  false, null, null, null, null, false, 4),
  ('contacts',    'contacts',    true,  false, null, null, null, null, false, 5),
  ('leads',       'leads',       true,  false, null, null, null, null, false, 6),
  ('deals',       'deals',       true,  false, null, null, null, null, false, 7),
  ('quotes',      'quotes',      true,  false, null, null, 'quote_items', 'quote_id', false, 8),
  ('proformas',   'proformas',   true,  false, null, null, 'proforma_items', 'proforma_id', false, 9),
  ('invoices',    'invoices',    true,  false, null, null, 'invoice_items', 'invoice_id', true, 10),
  ('cases',       'cases',       true,  false, null, null, null, null, false, 11),
  ('tasks',       'tasks',       true,  false, '{relatedModule,relatedId}', '{lead_id,contact_id,account_id,deal_id,campaign_id,case_id}', null, null, false, 12),
  ('meetings',    'meetings',    true,  false, '{relatedModule,relatedId}', '{lead_id,contact_id,account_id,deal_id,campaign_id,case_id}', null, null, false, 13),
  ('calls',       'calls',       true,  false, '{relatedModule,relatedId}', '{lead_id,contact_id,account_id,deal_id,campaign_id,case_id}', null, null, false, 14),
  ('notes',       'notes',       false, false, '{module,recordId}', '{lead_id,contact_id,account_id,deal_id,task_id,meeting_id,call_id,product_id,quote_id,proforma_id,invoice_id,campaign_id,case_id}', null, null, false, 15),
  ('attachments', 'attachments', false, false, '{module,recordId}', '{lead_id,contact_id,account_id,deal_id,task_id,meeting_id,call_id,product_id,quote_id,proforma_id,invoice_id,campaign_id,case_id}', null, null, false, 16),
  ('workflows',   'workflows',   false, true,  null, null, null, null, false, 17),
  ('reports',     'reports',     false, false, null, null, null, null, false, 18),
  ('templates',   'templates',   false, true,  null, null, null, null, false, 19)
on conflict (col) do update set tbl = excluded.tbl, owned = excluded.owned, manager_only = excluded.manager_only,
  parent_keys = excluded.parent_keys, parent_cols = excluded.parent_cols, items_tbl = excluded.items_tbl,
  items_fk = excluded.items_fk, has_payments = excluded.has_payments, load_order = excluded.load_order;

-- "leads" → "lead_id", and back
create or replace function private.fk_col(module text) returns text
language sql immutable set search_path = '' as $$ select left(module, -1) || '_id' $$;
create or replace function private.fk_module(col text) returns text
language sql immutable set search_path = '' as $$ select regexp_replace(col, '_id$', '') || 's' $$;

-- does a record exist (whoever owns it)? Used to drop links to records that are gone.
create or replace function private.row_exists(tbl text, rid text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare ok boolean;
begin
  execute format('select exists (select 1 from public.%I where id = $1)', tbl) using rid into ok;
  return ok;
end $$;

-- can the caller see this record? (row level security of its table decides)
create or replace function private.can_see_record(module text, rid text) returns boolean
language plpgsql stable set search_path = '' as $$
declare t text; ok boolean;
begin
  select m.tbl into t from private.crm_modules m where m.col = module;
  if t is null then return false; end if;
  execute format('select exists (select 1 from public.%I where id = $1)', t) using rid into ok;
  return ok;
end $$;

-- ------------------------------------------------------------------ triggers

create or replace function private.touch_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.db_updated_at := now();
  new.updated_by := auth.uid();
  -- changed by the database itself (a link cleared because its record was deleted):
  -- every open page should reload it, including the one that saved it last
  if pg_trigger_depth() > 1 then new.client_id := null; end if;
  return new;
end $$;

-- a copy of someone else's number (two reps who only see their own) gets the next free one
create or replace function private.renumber() returns trigger
language plpgsql security definer set search_path = '' as $$
declare prefix text; top int; taken boolean;
begin
  if new.number is null or btrim(new.number) = '' then return new; end if;
  perform pg_advisory_xact_lock(hashtext('hexigo-number:' || tg_table_name));
  execute format('select exists (select 1 from public.%I where id <> $1 and number = $2)', tg_table_name)
    using new.id, new.number into taken;
  if taken then
    prefix := coalesce(substring(new.number from '^(.*?)[0-9]+$'), case tg_table_name
      when 'quotes' then 'Q-' when 'proformas' then 'PI-' when 'invoices' then 'INV-' else 'CS-' end);
    execute format($q$select greatest(1000, coalesce(max(substring(number from '([0-9]+)$')::int), 1000))
                      from public.%I where number like $1 || '%%' and number ~ '[0-9]{1,9}$'$q$, tg_table_name)
      using prefix into top;
    new.number := prefix || (top + 1);
    new.client_id := null;               -- so the page that saved it receives the new number
  end if;
  return new;
end $$;

create or replace function private.drop_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.record_history where module = tg_argv[0] and record_id = old.id;
  return null;
end $$;

do $$
declare m record; t text;
begin
  for m in select * from private.crm_modules loop
    execute format('drop trigger if exists touch on public.%I', m.tbl);
    execute format('create trigger touch before insert or update on public.%I for each row execute function private.touch_row()', m.tbl);
    execute format('drop trigger if exists drop_history on public.%I', m.tbl);
    execute format('create trigger drop_history after delete on public.%I for each row execute function private.drop_history(%L)', m.tbl, m.col);
  end loop;
  foreach t in array array['quotes', 'proformas', 'invoices', 'cases'] loop
    execute format('drop trigger if exists renumber on public.%I', t);
    execute format('create trigger renumber before insert or update of number on public.%I for each row execute function private.renumber()', t);
  end loop;
end $$;

drop trigger if exists touch on public.app_settings;
create trigger touch before insert or update on public.app_settings for each row execute function private.touch_row();

-- The settings document: which parts each role may change; the team list always comes from members.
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
    end if;
  end if;
  new.doc := new.doc || jsonb_build_object(
    'users', coalesce((select jsonb_agg(m.name order by m.created_at) from public.members m where m.active), '[]'::jsonb),
    'roles', coalesce((select jsonb_object_agg(m.name, m.role) from public.members m where m.active), '{}'::jsonb));
  return new;
end $$;
drop trigger if exists guard on public.app_settings;
create trigger guard before insert or update on public.app_settings for each row execute function private.guard_app_settings();

-- team changes refresh the settings in both places (records stays in use until the new app is live)
create or replace function private.members_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.records set doc = doc, client_id = null where col = 'config' and id = 'settings';
  update public.app_settings set doc = doc, client_id = null where id = 'settings';
  return null;
end $$;

-- ------------------------------------------------------------------ row level security

do $$
declare m record; t text; p text;
begin
  for m in select * from private.crm_modules loop
    t := m.tbl;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    foreach p in array array['r', 'i', 'u', 'd'] loop
      execute format('drop policy if exists %I on public.%I', t || '_' || p, t);
    end loop;

    if m.owned then
      -- Sales Reps: only what they own, and they can't give it to someone else
      execute format('create policy %I on public.%I for select to authenticated using (private.is_manager() or owner_id = private.my_id())', t || '_r', t);
      execute format('create policy %I on public.%I for insert to authenticated with check (private.is_manager() or (private.is_member() and owner_id = private.my_id()))', t || '_i', t);
      execute format('create policy %I on public.%I for update to authenticated using (private.is_manager() or owner_id = private.my_id()) with check (private.is_manager() or (private.is_member() and owner_id = private.my_id()))', t || '_u', t);
      execute format('create policy %I on public.%I for delete to authenticated using (private.is_manager() or owner_id = private.my_id())', t || '_d', t);
    elsif m.manager_only then
      execute format('create policy %I on public.%I for select to authenticated using (private.is_member())', t || '_r', t);
      execute format('create policy %I on public.%I for insert to authenticated with check (private.is_manager())', t || '_i', t);
      execute format('create policy %I on public.%I for update to authenticated using (private.is_manager()) with check (private.is_manager())', t || '_u', t);
      execute format('create policy %I on public.%I for delete to authenticated using (private.is_manager())', t || '_d', t);
    elsif t = 'reports' then
      execute format('create policy %I on public.%I for select to authenticated using (private.is_member())', t || '_r', t);
      execute format('create policy %I on public.%I for insert to authenticated with check (private.is_manager() or (private.is_member() and owner_id = private.my_id()))', t || '_i', t);
      execute format('create policy %I on public.%I for update to authenticated using (private.is_manager() or owner_id = private.my_id()) with check (private.is_manager() or (private.is_member() and owner_id = private.my_id()))', t || '_u', t);
      execute format('create policy %I on public.%I for delete to authenticated using (private.is_manager() or owner_id = private.my_id())', t || '_d', t);
    end if;
  end loop;
end $$;

-- notes and files: follow the record they're attached to (each linked record must be visible)
create or replace function private.parent_ok(n public.notes) returns boolean
language sql stable set search_path = '' as $$
  select private.is_member()
     and (n.lead_id is null or exists (select 1 from public.leads x where x.id = n.lead_id))
     and (n.contact_id is null or exists (select 1 from public.contacts x where x.id = n.contact_id))
     and (n.account_id is null or exists (select 1 from public.accounts x where x.id = n.account_id))
     and (n.deal_id is null or exists (select 1 from public.deals x where x.id = n.deal_id))
     and (n.task_id is null or exists (select 1 from public.tasks x where x.id = n.task_id))
     and (n.meeting_id is null or exists (select 1 from public.meetings x where x.id = n.meeting_id))
     and (n.call_id is null or exists (select 1 from public.calls x where x.id = n.call_id))
     and (n.quote_id is null or exists (select 1 from public.quotes x where x.id = n.quote_id))
     and (n.proforma_id is null or exists (select 1 from public.proformas x where x.id = n.proforma_id))
     and (n.invoice_id is null or exists (select 1 from public.invoices x where x.id = n.invoice_id))
     and (n.case_id is null or exists (select 1 from public.cases x where x.id = n.case_id))
$$;
create or replace function private.parent_ok(n public.attachments) returns boolean
language sql stable set search_path = '' as $$
  select private.is_member()
     and (n.lead_id is null or exists (select 1 from public.leads x where x.id = n.lead_id))
     and (n.contact_id is null or exists (select 1 from public.contacts x where x.id = n.contact_id))
     and (n.account_id is null or exists (select 1 from public.accounts x where x.id = n.account_id))
     and (n.deal_id is null or exists (select 1 from public.deals x where x.id = n.deal_id))
     and (n.task_id is null or exists (select 1 from public.tasks x where x.id = n.task_id))
     and (n.meeting_id is null or exists (select 1 from public.meetings x where x.id = n.meeting_id))
     and (n.call_id is null or exists (select 1 from public.calls x where x.id = n.call_id))
     and (n.quote_id is null or exists (select 1 from public.quotes x where x.id = n.quote_id))
     and (n.proforma_id is null or exists (select 1 from public.proformas x where x.id = n.proforma_id))
     and (n.invoice_id is null or exists (select 1 from public.invoices x where x.id = n.invoice_id))
     and (n.case_id is null or exists (select 1 from public.cases x where x.id = n.case_id))
$$;

drop policy if exists notes_r on public.notes;
create policy notes_r on public.notes for select to authenticated using (private.is_manager() or private.parent_ok(notes));
drop policy if exists notes_i on public.notes;
create policy notes_i on public.notes for insert to authenticated with check (private.is_manager() or private.parent_ok(notes));
drop policy if exists notes_u on public.notes;
create policy notes_u on public.notes for update to authenticated using (private.is_manager() or private.parent_ok(notes)) with check (private.is_manager() or private.parent_ok(notes));
drop policy if exists notes_d on public.notes;
create policy notes_d on public.notes for delete to authenticated using (private.is_manager() or private.parent_ok(notes));

drop policy if exists attachments_r on public.attachments;
create policy attachments_r on public.attachments for select to authenticated using (private.is_manager() or private.parent_ok(attachments));
drop policy if exists attachments_i on public.attachments;
create policy attachments_i on public.attachments for insert to authenticated with check (private.is_manager() or private.parent_ok(attachments));
drop policy if exists attachments_u on public.attachments;
create policy attachments_u on public.attachments for update to authenticated using (private.is_manager() or private.parent_ok(attachments)) with check (private.is_manager() or private.parent_ok(attachments));
drop policy if exists attachments_d on public.attachments;
create policy attachments_d on public.attachments for delete to authenticated using (private.is_manager() or private.parent_ok(attachments));

-- line items and payments: follow their document
do $$
declare x record;
begin
  for x in select * from (values ('quote_items', 'quotes', 'quote_id'), ('proforma_items', 'proformas', 'proforma_id'),
                                 ('invoice_items', 'invoices', 'invoice_id'), ('invoice_payments', 'invoices', 'invoice_id')) v(t, p, fk) loop
    execute format('alter table public.%I enable row level security', x.t);
    execute format('revoke all on public.%I from anon, authenticated', x.t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', x.t);
    execute format('drop policy if exists %I on public.%I', x.t || '_all', x.t);
    execute format('create policy %I on public.%I for all to authenticated using (exists (select 1 from public.%I d where d.id = %I)) with check (exists (select 1 from public.%I d where d.id = %I))',
                   x.t || '_all', x.t, x.p, x.fk, x.p, x.fk);
  end loop;
end $$;

-- history: readable and addable with the record; nobody edits or deletes it
alter table public.record_history enable row level security;
revoke all on public.record_history from anon, authenticated;
grant select, insert on public.record_history to authenticated;
drop policy if exists record_history_r on public.record_history;
create policy record_history_r on public.record_history for select to authenticated using (private.can_see_record(module, record_id));
drop policy if exists record_history_i on public.record_history;
create policy record_history_i on public.record_history for insert to authenticated with check (private.is_member() and private.can_see_record(module, record_id));

alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
grant select, insert, update on public.app_settings to authenticated;
drop policy if exists app_settings_r on public.app_settings;
create policy app_settings_r on public.app_settings for select to authenticated using (private.is_member());
drop policy if exists app_settings_w on public.app_settings;
create policy app_settings_w on public.app_settings for insert to authenticated with check (private.is_member());
drop policy if exists app_settings_u on public.app_settings;
create policy app_settings_u on public.app_settings for update to authenticated using (private.is_member()) with check (private.is_member());

-- ------------------------------------------------------------------ doc ⇄ row

-- one table row (as jsonb) → the app's record
create or replace function private.row_doc(m private.crm_modules, r jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare d jsonb := '{}'; k text; v jsonb; rid text := r ->> 'id';
begin
  for k, v in select * from jsonb_each(r) loop
    if v = 'null'::jsonb or k in ('id', 'extra', 'client_id', 'updated_by', 'db_updated_at') then continue; end if;
    if k = 'owner_id' then d := d || jsonb_build_object('owner', private.member_name((v #>> '{}')::uuid));
    elsif k = 'author_id' then d := d || jsonb_build_object('by', private.member_name((v #>> '{}')::uuid));
    elsif m.parent_cols is not null and k = any (m.parent_cols) then
      d := d || jsonb_build_object(m.parent_keys[1], private.fk_module(k), m.parent_keys[2], v);
    else d := d || jsonb_build_object(private.snake_to_camel(k), v);
    end if;
  end loop;
  d := coalesce(r -> 'extra', '{}') || d;
  if m.items_tbl is not null then
    execute format($q$select coalesce(jsonb_agg(
        i.extra || jsonb_strip_nulls(jsonb_build_object('productId', i.product_id, 'name', i.name, 'note', i.note, 'qty', i.qty,
                                                         'price', i.price, 'discount', i.discount, 'discType', i.disc_type))
        order by i.position, i.id), '[]') from public.%I i where i.%I = $1$q$, m.items_tbl, m.items_fk)
      using rid into v;
    d := d || jsonb_build_object('items', v);
  end if;
  if m.has_payments then
    select coalesce(jsonb_agg(p.extra || jsonb_strip_nulls(jsonb_build_object('amount', p.amount, 'date', p.date, 'mode', p.mode,
             'ref', p.ref, 'by', private.member_name(p.author_id), 'at', p.at)) order by p.position, p.id), '[]')
      into v from public.invoice_payments p where p.invoice_id = rid;
    if v <> '[]'::jsonb then d := d || jsonb_build_object('payments', v); end if;
  end if;
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('at', h.at, 'by', h.by, 'msg', h.msg)) order by h.at, h.id), '[]')
    into v from (select * from public.record_history h where h.module = m.col and h.record_id = rid
                 order by h.at desc nulls last, h.id desc limit 60) h;
  if v <> '[]'::jsonb then d := d || jsonb_build_object('timeline', v); end if;
  return d;
end $$;

-- read records of one collection (all, or the ids given), page by page
create or replace function public.crm_docs(p_col text, p_ids text[] default null, p_from int default 0, p_limit int default 1000)
returns table (id text, doc jsonb)
language plpgsql stable set search_path = '' as $$
declare m private.crm_modules;
begin
  if p_col = 'config' then
    return query select s.id, s.doc from public.app_settings s where p_ids is null or s.id = any (p_ids);
    return;
  end if;
  select * into m from private.crm_modules c where c.col = p_col;
  if not found then raise exception 'Unknown collection %', p_col using errcode = '22023'; end if;
  return query execute format(
    'select t.id, private.row_doc($1, to_jsonb(t)) from public.%I t where $2 is null or t.id = any ($2) order by t.id offset $3 limit $4',
    m.tbl) using m, p_ids, greatest(p_from, 0), least(greatest(p_limit, 1), 1000);
end $$;

-- save one record: the row, its line items / payments, and any new history entries
create or replace function public.crm_put(p_col text, p_id text, p_doc jsonb, p_client text default null)
returns void
language plpgsql set search_path = '' as $$
declare
  m private.crm_modules; cols text[]; types text[]; sys text[] := array['id', 'owner_id', 'author_id', 'extra', 'client_id', 'updated_by', 'db_updated_at'];
  row jsonb := '{}'; extra jsonb := '{}'; k text; v jsonb; c text; i int; pm text; pid text; fkc text;
  fk record; sets text; e jsonb; o bigint;
begin
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then raise exception 'A record must be an object' using errcode = '22023'; end if;
  if p_col = 'config' then
    insert into public.app_settings as s (id, doc, client_id) values (p_id, p_doc, p_client)
      on conflict (id) do update set doc = excluded.doc, client_id = excluded.client_id;
    return;
  end if;
  select * into m from private.crm_modules x where x.col = p_col;
  if not found then raise exception 'Unknown collection %', p_col using errcode = '22023'; end if;
  select array_agg(a.attname::text order by a.attnum), array_agg(format_type(a.atttypid, a.atttypmod) order by a.attnum)
    into cols, types
    from pg_attribute a where a.attrelid = ('public.' || m.tbl)::regclass and a.attnum > 0 and not a.attisdropped;

  for k, v in select * from jsonb_each(p_doc) loop
    if k = 'id' then continue; end if;
    if k = 'owner' and 'owner_id' = any (cols) then row := row || jsonb_build_object('owner_id', private.member_id(v #>> '{}')); continue; end if;
    if k = 'by' and 'author_id' = any (cols) then row := row || jsonb_build_object('author_id', private.member_id(v #>> '{}')); continue; end if;
    if m.parent_keys is not null and k = any (m.parent_keys) then continue; end if;
    if (k = 'items' and m.items_tbl is not null) or (k = 'payments' and m.has_payments) or k = 'timeline' then continue; end if;
    c := private.camel_to_snake(k);
    i := array_position(cols, c);
    if i is null or c = any (sys) or (m.parent_cols is not null and c = any (m.parent_cols)) then
      extra := extra || jsonb_build_object(k, v);
      continue;
    end if;
    if v = '""'::jsonb then v := 'null'; end if;
    if types[i] like '%[]' and jsonb_typeof(v) = 'string' then v := jsonb_build_array(v); end if;   -- one value for a list column
    row := row || jsonb_build_object(c, v);
  end loop;

  if m.parent_keys is not null then
    pm := p_doc ->> m.parent_keys[1]; pid := nullif(p_doc ->> m.parent_keys[2], '');
    if pm is not null and pid is not null then
      fkc := private.fk_col(pm);
      if fkc = any (m.parent_cols) then row := row || jsonb_build_object(fkc, pid);
      else extra := extra || jsonb_build_object(m.parent_keys[1], pm, m.parent_keys[2], pid);
      end if;
    end if;
  end if;
  row := row || jsonb_build_object('id', p_id, 'extra', extra, 'client_id', p_client);

  -- links to records that no longer exist are cleared instead of failing the save
  for fk in
    select a.attname::text as col, rc.relname::text as ref
    from pg_constraint k2 join pg_attribute a on a.attrelid = k2.conrelid and a.attnum = k2.conkey[1]
    join pg_class rc on rc.oid = k2.confrelid
    where k2.conrelid = ('public.' || m.tbl)::regclass and k2.contype = 'f' and rc.relname <> 'members'
  loop
    if row ? fk.col and nullif(row ->> fk.col, '') is not null and not private.row_exists(fk.ref, row ->> fk.col) then
      row := row || jsonb_build_object(fk.col, null);
    end if;
  end loop;

  select string_agg(format('%I = excluded.%I', x, x), ', ') into sets
    from unnest(cols) x where x not in ('id', 'updated_by', 'db_updated_at');
  execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1) on conflict (id) do update set %s',
                 m.tbl, m.tbl, sets) using row;

  if m.items_tbl is not null and p_doc ? 'items' then
    execute format('delete from public.%I where %I = $1', m.items_tbl, m.items_fk) using p_id;
    o := 0;
    for e in select * from jsonb_array_elements(case when jsonb_typeof(p_doc -> 'items') = 'array' then p_doc -> 'items' else '[]' end) loop
      if jsonb_typeof(e) <> 'object' then continue; end if;
      execute format('insert into public.%I (%I, position, product_id, name, note, qty, price, discount, disc_type, extra) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
                     m.items_tbl, m.items_fk)
        using p_id, o,
              case when nullif(e ->> 'productId', '') is not null and private.row_exists('products', e ->> 'productId') then e ->> 'productId' end,
              nullif(e ->> 'name', ''), nullif(e ->> 'note', ''),
              nullif(e ->> 'qty', '')::numeric, nullif(e ->> 'price', '')::numeric, nullif(e ->> 'discount', '')::numeric,
              nullif(e ->> 'discType', ''),
              e - array['productId', 'name', 'note', 'qty', 'price', 'discount', 'discType'];
      o := o + 1;
    end loop;
  end if;

  if m.has_payments and p_doc ? 'payments' then
    delete from public.invoice_payments where invoice_id = p_id;
    o := 0;
    for e in select * from jsonb_array_elements(case when jsonb_typeof(p_doc -> 'payments') = 'array' then p_doc -> 'payments' else '[]' end) loop
      if jsonb_typeof(e) <> 'object' then continue; end if;
      insert into public.invoice_payments (invoice_id, position, amount, date, mode, ref, author_id, at, extra)
      values (p_id, o, (e ->> 'amount')::numeric, nullif(e ->> 'date', '')::date, nullif(e ->> 'mode', ''), nullif(e ->> 'ref', ''),
              private.member_id(e ->> 'by'), private.ts_or_null(e ->> 'at'),
              e - array['amount', 'date', 'mode', 'ref', 'by', 'at']);
      o := o + 1;
    end loop;
  end if;

  if jsonb_typeof(p_doc -> 'timeline') = 'array' then
    for e in select * from jsonb_array_elements(p_doc -> 'timeline') loop
      if jsonb_typeof(e) <> 'object' then continue; end if;
      if not exists (select 1 from public.record_history h
                     where h.module = p_col and h.record_id = p_id
                       and h.at is not distinct from private.ts_or_null(e ->> 'at')
                       and h.by is not distinct from (e ->> 'by') and h.msg is not distinct from (e ->> 'msg')) then
        insert into public.record_history (module, record_id, at, by, msg)
        values (p_col, p_id, private.ts_or_null(e ->> 'at'), e ->> 'by', e ->> 'msg');
      end if;
    end loop;
  end if;
end $$;

create or replace function public.crm_delete(p_col text, p_id text) returns void
language plpgsql set search_path = '' as $$
declare t text;
begin
  if p_col = 'config' then raise exception 'Settings can''t be deleted' using errcode = '42501'; end if;
  select m.tbl into t from private.crm_modules m where m.col = p_col;
  if t is null then raise exception 'Unknown collection %', p_col using errcode = '22023'; end if;
  execute format('delete from public.%I where id = $1', t) using p_id;
end $$;

revoke all on function public.crm_docs(text, text[], int, int), public.crm_put(text, text, jsonb, text), public.crm_delete(text, text) from public, anon;
grant execute on function public.crm_docs(text, text[], int, int), public.crm_put(text, text, jsonb, text), public.crm_delete(text, text) to authenticated, service_role;
grant usage on schema private to authenticated;
grant execute on all functions in schema private to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ------------------------------------------------------------------ copy from public.records

create table if not exists private.copy_issues (
  at timestamptz not null default now(), col text, id text, problem text
);

-- Copies every record from public.records into the new tables. reset = true empties the new
-- tables first (use it right before switching the app over, to pick up recent changes).
create or replace function private.copy_from_records(reset boolean default false) returns table (col text, copied int, failed int)
language plpgsql security definer set search_path = '' as $$
declare m private.crm_modules; r record; ok int; bad int;
begin
  if reset then
    delete from public.record_history;
    for m in select * from private.crm_modules order by load_order desc loop
      execute format('delete from public.%I', m.tbl);
    end loop;
    delete from public.app_settings;
  end if;
  delete from private.copy_issues;

  insert into public.app_settings (id, doc)
    select 'settings', x.doc from public.records x where x.col = 'config' and x.id = 'settings'
    on conflict (id) do update set doc = excluded.doc;
  col := 'config'; copied := (select count(*) from public.app_settings); failed := 0; return next;

  for m in select * from private.crm_modules order by load_order loop
    ok := 0; bad := 0;
    for r in select x.id, x.doc from public.records x where x.col = m.col order by x.id loop
      begin
        perform public.crm_put(m.col, r.id, r.doc, null);
        ok := ok + 1;
      exception when others then
        bad := bad + 1;
        insert into private.copy_issues (col, id, problem) values (m.col, r.id, sqlerrm);
      end;
    end loop;
    col := m.col; copied := ok; failed := bad; return next;
  end loop;
end $$;
revoke all on function private.copy_from_records(boolean) from public, anon, authenticated;

-- ------------------------------------------------------------------ live updates and files

do $$
declare t text;
begin
  for t in select tbl from private.crm_modules union all select 'app_settings' loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- a file can be read by whoever can see its attachment row (or uploaded it)
drop policy if exists attachments_read on storage.objects;
create policy attachments_read on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (
    private.is_manager()
    or (private.is_member() and (
          owner_id = (select auth.uid())::text
          or exists (select 1 from public.attachments a where a.asset_id = name)
          or exists (select 1 from public.records r where r.col = 'attachments' and r.doc ->> 'assetId' = name)))));

-- ------------------------------------------------------------------ first copy

select * from private.copy_from_records(false);
