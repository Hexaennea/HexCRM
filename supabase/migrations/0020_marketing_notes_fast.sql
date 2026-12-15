-- 0020: faster notes and attachments for Marketing. Changes two read rules only; no rows are touched.
--
-- A note (or attachment) is visible when its parent record is (private.parent_ok). For Marketing that
-- meant looking up the note's lead once per note: ~25 s to load 8,000+ notes.
-- Marketing can see every lead (leads_r, 0015) and notes.lead_id is a foreign key, so a note whose
-- only parent is a lead is always visible to Marketing. That case is now answered straight away;
-- every other note still goes through parent_ok. Who can see what does not change.
-- Safe to run more than once.

alter policy notes_r on public.notes using (
  (select private.is_manager())
  or ((select private.is_marketing()) and (select private.is_member())
      and lead_id is not null and contact_id is null and account_id is null and deal_id is null
      and task_id is null and meeting_id is null and call_id is null and quote_id is null
      and proforma_id is null and invoice_id is null and case_id is null)
  or private.parent_ok(notes.*));

alter policy attachments_r on public.attachments using (
  (select private.is_manager())
  or ((select private.is_marketing()) and (select private.is_member())
      and lead_id is not null and contact_id is null and account_id is null and deal_id is null
      and task_id is null and meeting_id is null and call_id is null and quote_id is null
      and proforma_id is null and invoice_id is null and case_id is null)
  or private.parent_ok(attachments.*));
