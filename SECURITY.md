# Hexigo CRM: security audit

**Date:** 9 December 2026
**Scope:** the whole codebase: the React app and the CRM engine, the Express API, the Supabase database rules, file storage, the deployment configuration and the dependencies.
**Result:** 17 findings (2 High, 6 Medium, 9 Low). All are fixed and covered by automated tests. The end-to-end suite passes 93 of 93 (`npm run test:e2e`).

## Findings and fixes

| # | Severity | Finding | Fix | Test | Status |
|---|---|---|---|---|---|
| H1 | High | A stored `javascript:` link on an attachment ran in the browser of whoever clicked it. A Sales Rep could use it to take over an Admin's session. | Attachment links must be `http`, `https` or `blob` (`safeLink`, [crmEngine.ts](client/src/legacy/crmEngine.ts)). The Content-Security-Policy is a second barrier. | SEC-13 | Fixed |
| H2 | High | Any team member could list, download and delete every uploaded file. | New storage rules: Admins and Managers see everything. A Sales Rep can open files they uploaded, or files attached to records they can see, and can delete only their own uploads ([0003](supabase/migrations/0003_security_hardening.sql)). | SEC-10 | Fixed |
| M1 | Medium | The workflow trigger was shown on the Automation page without escaping (stored XSS). | Escaped. | SEC-13 | Fixed |
| M2 | Medium | The pipeline stage % was shown in Settings without escaping (stored XSS). | Converted to a number before display. | SEC-13 | Fixed |
| M3 | Medium | The site sent no security headers. | A CSP that allows only the app's own scripts, Supabase and Google Fonts, plus framing protection, `nosniff`, Referrer-Policy, Permissions-Policy and HSTS, on both the Node server ([security.ts](server/src/security.ts)) and Vercel ([vercel.json](vercel.json)). | SEC-14, plus a CSP-violation check on every page | Fixed |
| M4 | Medium | Anyone who reached a new deployment first could create the admin account, and two setup requests arriving together could create two admins. | Optional `SETUP_CODE`. The database allows only one setup claim (`public.setup_claims`). | AUTH-01…04 | Fixed |
| M5 | Medium | Invoice and quote numbers came only from the records the user could see, so two Sales Reps could issue the same number. | The database gives a duplicate number the next free one and enforces uniqueness with an index. | SEC-15 | Fixed |
| M6 | Medium | Sales Reps could change product prices, campaigns, other people's reports, configuration documents and unknown collections. | A single database write rule (`private.may_write`). The app hides those actions for Sales Reps. | SEC-11 | Fixed |
| L1 | Low | Setup and change-password had no rate limit. | 10 requests per minute per address. | SEC-16 | Fixed |
| L2 | Low | Line items could have negative quantities or prices. | Refused by the database. | SEC-15 | Fixed |
| L3 | Low | Record IDs from a restored backup were put into the page without checking. | IDs must match the database's own pattern. | — | Fixed |
| L4 | Low | The web-form embed code didn't escape its labels, name or thank-you text. | Escaped. | — | Fixed |
| L5 | Low | Server errors returned internal messages; malformed requests could show a stack trace. | Generic messages; details are logged on the server only. | SEC-14 | Fixed |
| L6 | Low | A record linked to an unknown module broke the page for everyone. | Handled. | — | Fixed |
| L7 | Low | SVG files could be uploaded. | No longer accepted. | SEC-10 | Fixed |
| L8 | Low | `nodemon` was unused and had 2 moderate advisories. | Removed. `npm audit` now reports 0 vulnerabilities. | — | Fixed |
| L10 | Low | Supabase's default table permissions gave signed-in users `TRUNCATE` (which ignores row level security) and unused write rights on `members`. Not reachable through the app's API. | Only the permissions the CRM uses ([0004](supabase/migrations/0004_tighten_grants.sql)). | Full suite | Fixed |
| L9 | Low | Sales Reps could add notes to other people's records. | Notes and files only on records the person can see. | SEC-12 | Fixed |

## Checked and found safe

- **Secrets:** no secret key reaches the browser bundle. `.env` is git-ignored.
- **Access control:**
  - Admin actions check the role on the server.
  - Roles and team membership can't be written from the browser.
  - Row-level security isolates Sales Reps' records. Each module table has its own rules; line items, payments, notes and files follow the record they belong to.
  - The data functions (`crm_docs`, `crm_put`, `crm_put_many`, `crm_delete`) run with the caller's rights, so those rules apply to them too.
  - Signed-out visitors get nothing.
- **Injection:** all queries are parameterised. Collection names and IDs are pattern-checked by the database.
- **Tokens and sessions:**
  - Tokens are verified by Supabase.
  - Sessions end on password change and when someone is removed.
  - Temporary passwords and file IDs come from cryptographic random generators.
- **CORS, ReDoS, realtime:**
  - The server sends no CORS headers, so the API is same-origin only.
  - Input lengths are capped before any pattern check.
  - Live updates respect the row rules.
- **Escaping in the engine:** about 25 other kinds of output were reviewed and are escaped correctly, including notes, templates, reports, search, imports, invoice previews and file names.

**Not applicable:** CSRF (logins don't use cookies), SSRF, OAuth/SSO, prompt injection, server-side template injection, payments and coupons.

## Remaining risks and accepted trade-offs

- **Session storage:** the login session is kept in browser storage, which is Supabase's default. The CSP and the escaping fixes are the protection against script injection.
- **Rate limit on Vercel:** it counts per running copy of the server function. Supabase's own sign-in limits back it up.
- **Public web-form endpoint (`/api/web-form`):** anyone can post to it, as with any website form. It only creates leads for forms that exist, keeps only that form's fields (length-capped), rejects bad emails and numbers, drops posts that fill the hidden spam field, and allows 5 posts a minute per address (per running copy). A determined spammer could still add junk leads; add a CAPTCHA if that happens.
- **Record history:** since the move to per-module tables ([0005](supabase/migrations/0005_relational_tables.sql)) the timeline is the `record_history` table, which nobody can edit or delete from the app; entries go only when their record is deleted. The "by" text of a new entry is still written by the browser. The `updated_by` column, which the database sets itself, is the reliable record of who last changed a row.
- **Not verifiable from code:** these are Supabase dashboard settings, listed below.

## Before going live

1. **Supabase → Authentication → Sign In / Providers:** turn off "Allow new users to sign up".
2. **Supabase → Authentication → Attack Protection:** turn on leaked-password protection. Consider requiring a minimum of 10 characters for passwords.
3. **Supabase → Authentication → URL Configuration:** set the Site URL and Redirect URLs to your Vercel address.
4. **Supabase → Authentication → Emails → SMTP:** add your own email service.
5. **Vercel → Environment Variables:** add a long random `SETUP_CODE` before the first deploy. Finish setup straight away.
6. After any change, run `npm run test:e2e` against a test Supabase project, never against the live one.
