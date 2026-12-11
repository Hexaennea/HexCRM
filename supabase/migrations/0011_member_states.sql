-- 0011: a Sales Rep covers several states (Leads → Auto-assign gives a lead to the reps who
-- cover its state first). members.state (one state) becomes members.states (a list); the
-- settings' `profiles` map now carries `states`.

alter table public.members add column if not exists states text[] not null default '{}';
update public.members set states = array[state] where state is not null and states = '{}';
alter table public.members drop constraint if exists members_states_ok;
alter table public.members add constraint members_states_ok check (
  cardinality(states) <= 40 and array_position(states, null) is null);
alter table public.members drop constraint if exists members_state_ok;
alter table public.members drop column if exists state;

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
    'profiles', coalesce((select jsonb_object_agg(m.name, jsonb_build_object('languages', to_jsonb(m.languages), 'states', to_jsonb(m.states)))
                          from public.members m where m.active), '{}'::jsonb));
  return new;
end $$;

update public.app_settings set doc = doc, client_id = null where id = 'settings';
