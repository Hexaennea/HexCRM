-- Save many records of one collection in one call (the Google Sheet sync sends up to 200
-- leads at a time). Same rules as crm_put; all or nothing.
create or replace function public.crm_put_many(p_col text, p_rows jsonb, p_client text default null)
returns int
language plpgsql set search_path = '' as $$
declare e jsonb; n int := 0;
begin
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Send an array of {id, doc}' using errcode = '22023'; end if;
  for e in select * from jsonb_array_elements(p_rows) loop
    perform public.crm_put(p_col, e ->> 'id', e -> 'doc', p_client);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.crm_put_many(text, jsonb, text) from public, anon;
grant execute on function public.crm_put_many(text, jsonb, text) to authenticated, service_role;
