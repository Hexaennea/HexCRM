-- 0009: date-times come back the way the app writes them.
-- The app's date-time fields and the lead import write "2026-06-05T14:30" (no seconds), but a
-- timestamp column read back as "2026-06-05T14:30:00". The app compares old and new values as
-- text when it writes the record's history, so the next edit would log a change nobody made.
-- A time with zero seconds is now returned without them; times with seconds are unchanged.

alter table private.crm_modules add column if not exists ts_cols text[];
update private.crm_modules m set ts_cols = (
  select array_agg(a.attname::text) from pg_attribute a
  where a.attrelid = ('public.' || m.tbl)::regclass and a.attnum > 0 and not a.attisdropped
    and a.atttypid = 'timestamp'::regtype);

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
    elsif k = any (coalesce(m.ts_cols, '{}')) and (v #>> '{}') ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$' then
      d := d || jsonb_build_object(private.snake_to_camel(k), left(v #>> '{}', 16));   -- 14:30:00 → 14:30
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
