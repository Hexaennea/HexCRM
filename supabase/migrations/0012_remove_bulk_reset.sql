-- Removes the one-off copy from public.records into the module tables.
--
-- The module tables are now the live data and public.records is an old, frozen copy.
-- copy_from_records(true) emptied every module table and refilled it from that old copy,
-- which deleted live leads on 2026-12-11; even copy_from_records(false) writes the old
-- copy over newer rows. Nothing in the app needs it any more, so it is dropped: there is
-- no longer any database function that empties the CRM tables.
drop function if exists private.copy_from_records(boolean);
