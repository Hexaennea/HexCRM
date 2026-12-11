-- 0010: each team member's spoken languages and state.
-- Stored on public.members (only the Admin changes them, through the server API, like roles).
-- The settings document gets a read-only `profiles` map { name: { languages, state } }, built by
-- the database from members the same way as `users` and `roles`, so every page can show it.

alter table public.members add column if not exists languages text[] not null default '{}';
alter table public.members add column if not exists state text;
alter table public.members drop constraint if exists members_languages_ok;
alter table public.members add constraint members_languages_ok check (
  cardinality(languages) <= 20 and array_position(languages, null) is null);
alter table public.members drop constraint if exists members_state_ok;
alter table public.members add constraint members_state_ok check (state is null or length(state) between 1 and 80);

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
    'roles', coalesce((select jsonb_object_agg(m.name, m.role) from public.members m where m.active), '{}'::jsonb),
    'profiles', coalesce((select jsonb_object_agg(m.name, jsonb_build_object('languages', to_jsonb(m.languages), 'state', m.state))
                          from public.members m where m.active), '{}'::jsonb));
  return new;
end $$;

-- refresh the settings so `profiles` appears straight away
update public.app_settings set doc = doc, client_id = null where id = 'settings';
