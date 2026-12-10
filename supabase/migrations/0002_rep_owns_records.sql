-- Sales Reps may only create records they own (and keep owning the ones they edit),
-- so a plain insert can't put a record in someone else's name.
drop policy if exists records_insert on public.records;
create policy records_insert on public.records for insert to authenticated
  with check (
    (select private.my_role()) is not null
    and (
      (select private.my_role()) in ('Admin', 'Manager')
      or (not private.manager_only(col) and (not private.owned(col) or owner = (select private.my_name())))
    )
  );

drop policy if exists records_update on public.records;
create policy records_update on public.records for update to authenticated
  using (
    private.can_see(col, owner, doc, (select private.my_role()), (select private.my_name()))
    and ((select private.my_role()) in ('Admin', 'Manager') or not private.manager_only(col))
  )
  with check (
    (select private.my_role()) is not null
    and (
      (select private.my_role()) in ('Admin', 'Manager')
      or (not private.manager_only(col) and (not private.owned(col) or owner = (select private.my_name())))
    )
  );
