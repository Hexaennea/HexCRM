-- 0008: values that don't fit their column no longer block a save; file-access rule fix.
--
-- 1. In the old single-table model any field could hold any text. Now a number, date or yes/no
--    column refused text such as "10-15" trucks or a date typed as 12/10/2026, and the whole save
--    failed (this would hit CSV imports and the sheet sync). Such a value is now kept, exactly as
--    given, in the row's `extra` JSON, and the column stays empty. Nothing is lost and the app
--    reads the value back unchanged.
-- 2. Storage rule `attachments_read`: the check for "a file attached to a record you can see"
--    compared the attachment's asset id with its own file name instead of the stored file's name,
--    so Sales Reps couldn't open files other people attached to their records.

-- does a JSON value fit a column of this type (as format_type names it)?
create or replace function private.fits(v jsonb, t text) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when v is null or jsonb_typeof(v) = 'null' or t = 'jsonb' then true
    when t like '%[]' then jsonb_typeof(v) = 'array'
      and not exists (select 1 from jsonb_array_elements(v) e where jsonb_typeof(e) in ('object', 'array'))
    when jsonb_typeof(v) in ('object', 'array') then false
    when t = 'text' then true
    when t = 'boolean' then jsonb_typeof(v) = 'boolean'
    when t in ('numeric', 'integer', 'bigint') then
      jsonb_typeof(v) = 'number' and pg_input_is_valid(v #>> '{}', t)
      or jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^\s*[-+]?(\d+\.?\d*|\.\d+)\s*$' and pg_input_is_valid(v #>> '{}', t)
    when t in ('date', 'timestamp without time zone') then
      jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^\d{4}-\d{2}-\d{2}' and pg_input_is_valid(v #>> '{}', t)
    else jsonb_typeof(v) = 'string' and pg_input_is_valid(v #>> '{}', t)
  end
$$;
grant execute on function private.fits(jsonb, text) to authenticated, service_role;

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
    if not private.fits(v, types[i]) then extra := extra || jsonb_build_object(k, v); continue; end if;   -- keep it, unchanged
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

drop policy if exists attachments_read on storage.objects;
create policy attachments_read on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (
    private.is_manager()
    or (private.is_member() and (
          owner_id = (select auth.uid())::text
          -- a file record this person can see (the attachments table's row rules apply here)
          or exists (select 1 from public.attachments a where a.asset_id = objects.name)
          or exists (select 1 from public.records r where r.col = 'attachments' and r.doc ->> 'assetId' = objects.name)))));
