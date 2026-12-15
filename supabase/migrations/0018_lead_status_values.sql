-- New lead status list:
--   Not Contacted, Prospecting, Engaged, Qualified, Negotiation/Proposal Sent, Closed Won, Closed Lost, Junk
-- Moves existing leads from the old names to the new ones, and keeps the lead-scoring rules pointing at
-- the renamed values. "Closed Lost" leads carry a Lost Reason (extra->>'lostReason'); leads moved there
-- from an old status get a reason that says where they came from.
--
--   Attempted to Contact, Contact in Future → Prospecting
--   Contacted                               → Engaged
--   Pre-Qualified                           → Qualified
--   Not Qualified                           → Closed Lost  (reason: "Not qualified")
--   Lost Lead                               → Closed Lost  (reason: "Lost lead (before the status change)")
--   Junk Lead                               → Junk
--   Not Contacted, Converted                → unchanged

create or replace function private.map_lead_status(s text) returns text
language sql immutable set search_path = '' as $$
  select case s
    when 'Attempted to Contact' then 'Prospecting'
    when 'Contact in Future'    then 'Prospecting'
    when 'Contacted'            then 'Engaged'
    when 'Pre-Qualified'        then 'Qualified'
    when 'Not Qualified'        then 'Closed Lost'
    when 'Lost Lead'            then 'Closed Lost'
    when 'Junk Lead'            then 'Junk'
    else s end
$$;

update public.leads
   set extra = case
                 when coalesce(extra ->> 'lostReason', '') <> '' then extra
                 when lead_status = 'Not Qualified' then extra || '{"lostReason": "Not qualified"}'
                 when lead_status = 'Lost Lead'     then extra || '{"lostReason": "Lost lead (before the status change)"}'
                 else extra end,
       lead_status = private.map_lead_status(lead_status)
 where lead_status in ('Attempted to Contact', 'Contact in Future', 'Contacted', 'Pre-Qualified', 'Not Qualified', 'Lost Lead', 'Junk Lead');

-- lead-scoring rules that test the status
update public.app_settings
   set doc = jsonb_set(doc, '{scoring}', (
         select coalesce(jsonb_agg(case when e ->> 'module' = 'leads' and e ->> 'field' = 'leadStatus'
                                        then jsonb_set(e, '{value}', to_jsonb(private.map_lead_status(e ->> 'value')))
                                        else e end order by n), '[]'::jsonb)
           from jsonb_array_elements(doc -> 'scoring') with ordinality as t(e, n))),
       client_id = null
 where id = 'settings' and jsonb_typeof(doc -> 'scoring') = 'array';

drop function private.map_lead_status(text);
