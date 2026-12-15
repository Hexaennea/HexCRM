-- 0019: faster loading. Changes how rules are checked and how pages are read; no rows are touched.
--
-- 1. Row level security rules called the role checks (is_manager(), my_id(), module_ok('leads'), …)
--    once for EVERY row. With 5,000+ leads and 8,000+ notes that alone cost ~0.5–0.8 s per read.
--    Wrapped as (select private.is_manager()) Postgres works the answer out once per query instead.
--    Same rules, same answers: these functions only depend on who is signed in, not on the row.
--    Row-dependent checks (parent_ok, can_see, may_write, …) are left as they are.
--
-- 2. crm_docs built the full document for every row it skipped over to reach a page
--    (page 6 of leads built 6,000 documents to return 1,000). It now picks the page's rows first
--    and builds documents only for those. Output is identical.
--
-- Safe to run more than once. Policies added by later migrations should use the (select …) form.

-- 1. role checks once per query
do $$
declare p record; q text; c text; changed int := 0;
  fns constant text := 'is_member|is_manager|is_marketing|is_admin|my_id|my_role|my_name|can_assign_invalid';
  -- undo an earlier wrap, then wrap: running this twice gives the same result
  function_unwrap constant text := '\(\s*SELECT\s+(private\.(?:' || fns || ')\(\))\s+AS\s+\w+\)';
  module_unwrap constant text := '\(\s*SELECT\s+(private\.module_ok\(''[^'']*''::text\))\s+AS\s+\w+\)';
begin
  for p in select schemaname, tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' loop
    q := p.qual; c := p.with_check;
    if q is not null then
      q := regexp_replace(q, function_unwrap, '\1', 'g');
      q := regexp_replace(q, module_unwrap, '\1', 'g');
      q := regexp_replace(q, 'private\.(' || fns || ')\(\)', '(select private.\1())', 'g');
      q := regexp_replace(q, '(private\.module_ok\(''[^'']*''::text\))', '(select \1)', 'g');
    end if;
    if c is not null then
      c := regexp_replace(c, function_unwrap, '\1', 'g');
      c := regexp_replace(c, module_unwrap, '\1', 'g');
      c := regexp_replace(c, 'private\.(' || fns || ')\(\)', '(select private.\1())', 'g');
      c := regexp_replace(c, '(private\.module_ok\(''[^'']*''::text\))', '(select \1)', 'g');
    end if;
    if q is distinct from p.qual then
      execute format('alter policy %I on %I.%I using (%s)', p.policyname, p.schemaname, p.tablename, q);
    end if;
    if c is distinct from p.with_check then
      execute format('alter policy %I on %I.%I with check (%s)', p.policyname, p.schemaname, p.tablename, c);
    end if;
    if q is distinct from p.qual or c is distinct from p.with_check then changed := changed + 1; end if;
  end loop;
  raise notice 'policies updated: %', changed;
end $$;

-- 2. build documents only for the requested page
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
    'select t.id, private.row_doc($1, to_jsonb(t))
       from (select * from public.%I t where $2 is null or t.id = any ($2) order by t.id offset $3 limit $4) t
      order by t.id',
    m.tbl) using m, p_ids, greatest(p_from, 0), least(greatest(p_limit, 1), 1000);
end $$;
