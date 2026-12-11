-- The server (secret key = service_role) saves leads from website forms and the Google Sheet
-- sync through crm_put, which uses the helpers and the module list in the private schema.
grant usage on schema private to service_role;
grant execute on all functions in schema private to service_role;
grant select on private.crm_modules to service_role;
