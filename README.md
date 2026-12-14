# Hexigo CRM — React + TypeScript + Supabase

A web-app version of `HEXAENNEA-CRM (1).html`, with the same screens and features. Data, sign-in,
live updates and file attachments run on **Supabase**; a small Express API handles the admin actions
that need Supabase's secret key. It deploys to **Vercel**.

## Run it locally

1. `npm install`
2. Copy `.env.example` to `.env` and fill in the four values (the comments in it say where each is
   in the Supabase dashboard). `.env` is git-ignored: never commit or share it.
3. `npm run db:migrate` creates the tables, access rules, live updates and the file bucket
   (safe to run again; only new migrations are applied).
4. `npm run dev`, then open the URL Vite prints. The first visit asks you to create the admin account.

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server + API (port 3000) in watch mode, reading `.env` |
| `npm run build` | Typecheck, build the React app to `dist/client` and the API to `dist/server` |
| `npm start` | Serve the built app and API from one Node server (any Node host) |
| `npm run db:migrate` | Apply `supabase/migrations/*.sql` to the database in `SUPABASE_DB_URL` |
| `npm run typecheck` | TypeScript checks only |

## Supabase settings

- **Authentication → Sign In / Providers:** Email on; **turn "Allow new users to sign up" off**.
  People join only when an admin adds them (the server creates their account).
- **Authentication → URL Configuration:** Site URL = where the CRM is served (e.g. the Vercel
  address); add `<that address>/**` and `http://localhost:5173/**` (and `:5174`) to Redirect URLs.
  Password-reset links go there.
- **Authentication → Emails → SMTP Settings:** add your own email service before real use. The
  built-in sender allows only a few emails per hour and only to members of your Supabase organisation,
  so "Forgot password?" emails won't reach teammates without it. Adding teammates doesn't need email
  (they get a temporary password).

## Automated tests

`npm run test:e2e` builds the app and runs 93 end-to-end test cases in a headless Chrome or Edge:
sign-in and team, every module, billing, activities, reports, automation, settings, role
security (role isolation, files, stored-script attacks, headers, rate limits) and screen sizes from 320 to 2560 px. The cases are listed in
[tests/e2e/TEST-CASES.md](tests/e2e/TEST-CASES.md); each run writes `tests/e2e/results/latest.md`.

- It **deletes all CRM data** at the start and end, so it refuses to run once the Supabase project
  has real team members. Use a separate free Supabase project for testing then:
  `npm run build && node --env-file=.env.test tests/e2e/run.mjs`.
- `npm run test:e2e -- SEC INV` runs only cases whose ID starts with those letters.
- `HEADFUL=1` shows the browser; `KEEP_DATA=1` keeps the test data afterwards.

## Deploy to Vercel

1. Get the code to Vercel, either way works:
   - **GitHub:** push the project (`.env` stays out of git) and in Vercel choose *Add New → Project → Import*.
   - **From this folder:** `npx vercel` (first time: log in and accept the suggested settings), later
     `npx vercel --prod`. `.vercelignore` keeps `.env` and `data/` from being uploaded.

   `vercel.json` sets everything else: the build (`npm run build`), the output (`dist/client`), the
   `/api/*` routes to the Express app in `api/index.js`, the security headers, and the region `bom1`
   (Mumbai, next to the Supabase project in `ap-south-1`; change both together if you move it).
2. In the Vercel project → Settings → Environment Variables (Production) add `SUPABASE_URL`,
   `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` and `SETUP_CODE` (not `SUPABASE_DB_URL`; migrations run
   from your computer). Optional: `APP_TIMEZONE` (default `Asia/Kolkata`), the timezone for web-form lead times.
   Changing a variable needs a redeploy (Deployments → ⋯ → Redeploy).
3. After the first deploy, put the Vercel address into Supabase → Authentication → URL Configuration:
   Site URL `https://<your-app>.vercel.app`, Redirect URLs `https://<your-app>.vercel.app/**` (keep
   `http://localhost:5173/**` for local work). Then open the site and create the admin straight away.
4. Supabase → Authentication → Emails → SMTP: set up your own mail sender so "Forgot password?" emails
   reach people (Supabase's built-in sender is only for testing).
5. Web forms: copy the *Embed code* again from the deployed site. It posts to
   `https://<your-app>.vercel.app/api/web-form`, which saves the lead, auto-assigns it and runs the
   "on create" workflows.

## Daily lead sync from Google Sheets

`scripts/google-sheet-sync.gs` runs inside the lead sheet's Apps Script project, next to the
existing `exportYesterdayLeads` script, which it does not change. Once a day it waits for that
export (same document lock, and a check that the "proper lead" tab holds yesterday's leads,
retrying every 30 minutes if not), then sends the tab to `POST /api/import/leads`. The CRM skips
leads whose phone, email or Meta id it already has and runs "on create" workflows. Each run is
logged in the sheet's "crm sync log" tab.

The synced leads arrive **without an owner**. A Manager or Admin then opens **Leads → Auto-assign**:
a summary shows today's new leads, the split by state, how each state was matched and the reps,
and who will get how many. Nothing changes until **Assign** is pressed. Each lead goes to the
least-loaded of:
1. the Sales Reps who **cover the lead's state**;
2. if nobody covers it, the reps who **speak the state's language** (`STATE_LANGS` in
   `crmEngine.ts`; e.g. Maharashtra tries Marathi, then Hindi);
3. otherwise (no recognised state, or no match) all Sales Reps.

Workflow tasks for a lead move with it.

**Invalid leads** (the "invalid data lead" tab: bad or missing phone number or postcode) go to
`POST /api/import/invalid-leads` and land in the **Invalid Leads** tab of the Leads page (their own
table `invalid_leads`, migration 0014) as *Unassigned*, never in the lead list, its counts or Auto-assign. The phone number
and postcode are kept exactly as received; corrections go in separate fields. Each row needs the
Sheet's stable lead id (Sheet1's `id` column; without one the script uses a fingerprint of the
row's original values, never the row number), so a retry never creates a copy or resets
anything. **Marketing** users and Admins use **Assign to user** (active Sales Reps only; Managers can
see the tab but not assign); the database records who assigned it and when, and the assigned rep
sees it in their Invalid Leads tab. A Marketing user sees only the Leads page: every lead,
view-only, plus the Invalid Leads tab (migration 0015 enforces this in the database). The two imports have separate status,
counts and retry progress in "daily lead summary" (columns 13-19), so a failed invalid-lead import
never re-sends proper leads. `npm run test:unit` checks the import endpoint.

1. `SHEET_IMPORT_KEY` in `.env` → `npm run vercel:env` → `npm run deploy`.
2. In the sheet: Extensions → Apps Script → **+ → Script**, name it `HexCrmSync`, paste the file.
   Set `HOUR` to after the export's scheduled time.
3. Project Settings → Script properties → `HEXCRM_IMPORT_KEY` = the `SHEET_IMPORT_KEY` value.
4. Run `hexCrmTest` (saves nothing; see the log tab).
5. Triggers: replace the `exportYesterdayLeads` trigger with one daily trigger on `hexCrmDailyJob`,
   which runs the export and then, only if it succeeded, the sync.
6. Notifications (off by default): set `NOTIFY: true`, then run `hexCrmTestNotification` once (grants email permission). Each day the job writes one row to
   the "daily lead report" tab (total, proper, invalid, added to CRM, duplicates, status) and
   emails that summary to `NOTIFY_EMAILS` (default: the script owner), also on failures.

## How it is put together

```
client/                       React + TypeScript (Vite)
  src/main.tsx                connects to Supabase, checks sign-in, mounts the CRM or the sign-in screen
  src/auth/SignIn.tsx         sign in, first-run admin setup, choose/reset password screens
  src/auth/session.ts         sign-in state, the engine's account hooks and dialogs
  src/platform/supabase.ts    the browser's Supabase client (URL + publishable key from /api/config)
  src/platform/host.ts        the engine's data back end: module tables, live updates, files
  src/legacy/crmEngine.ts     the original CRM script (see below)
  src/components/CrmShell.tsx the original <body> markup as JSX
  src/ux/, styles/fluid.css   interaction layer (motion, gestures, materials)
  src/components/ui/          shadcn/ui components (button, input, label, card)
server/src/                   Express + TypeScript
  api.ts                      admin actions that need the secret key (see the list at the top)
  webform.ts                  public endpoint for website forms → new leads
  sheetImport.ts / leads.ts   Google Sheet lead sync / shared "new lead" logic (assign, workflows)
  supabase.ts                 reads .env, creates the Supabase admin client
  app.ts / index.ts           the Express app / local server
api/index.js                  the same app as a Vercel function
supabase/migrations/          database schema, access rules, triggers, storage bucket
shared/                       default settings and the 23 starter templates (seeded on first sign-in)
```

**Data.** Each module has its own table ([0005](supabase/migrations/0005_relational_tables.sql)):
`products`, `campaigns`, `web_forms`, `accounts`, `contacts`, `leads`, `deals`, `quotes`, `proformas`,
`invoices`, `cases`, `tasks`, `meetings`, `calls`, `notes`, `attachments`, `workflows`, `reports`,
`templates`, plus `app_settings` for the settings.
- Real columns with foreign keys: owners point to `members`, a deal to its account and contact, an
  invoice to its deal, and a task, note or file to the record it belongs to (deleting a record removes
  its notes and files).
- Line items and payments are child tables (`quote_items`, `proforma_items`, `invoice_items`,
  `invoice_payments`); the timeline is the append-only `record_history`.
- Fields a table has no column for are kept in its `extra` JSON column, so custom fields still work.
  So is a value that doesn't fit its column, such as "10-15" in a number field or a date typed
  another way ([0008](supabase/migrations/0008_flexible_values.sql)): the save goes through and the
  value comes back exactly as typed. Date-times come back in the app's own `2026-06-05T14:30` form
  ([0009](supabase/migrations/0009_datetime_shape.sql)).
- The browser and the server read and write through four database functions: `crm_docs`, `crm_put`,
  `crm_put_many` and `crm_delete`. They turn a row into the document shape the original engine
  expects, so its screens didn't change. They run with the caller's rights, so row level security
  still decides what each person sees.
- Each browser loads what it may see, then follows changes through Supabase Realtime.
- Attachments go to the private `attachments` bucket and open through short-lived signed links.
- The old single `public.records` table is no longer used. It is an old, frozen copy: never copy it
  back over the module tables (the copy function was removed in migration 0012 for that reason).
  `npx tsx --env-file=.env tests/adapter-check.ts` checks the data layer against the live database
  with QA records it deletes afterwards.

**No bulk deletes.** Nothing in this project empties a table or deletes data in bulk. Records are
deleted only by a person in the app, one at a time. Only an **Admin** sees Delete buttons, and the database enforces it (migration 0013); the one exception is a lead removed by converting it to a contact. The e2e suite removes only its QA test people.

**People and roles.** `public.members` is the team: name, email, role, active, and whether the
person still has a temporary password. The settings' team list and roles are copied from it by a
trigger, so they can't be edited any other way.

- First visit: create the admin account (only possible while there is nobody).
- Admins add people in **Settings → Users & roles** and pass on the temporary password shown; the
  person chooses their own at first sign-in. A Sales Rep also needs the languages they speak (30
  Indian languages) and the states they cover; the ✎ button changes them later. They are stored on
  `public.members` (`languages`, `states`) and shown to everyone through the settings' `profiles`. The 🔒 button gives someone a new temporary password.
  Removing someone blocks their sign-in and cuts off open pages within seconds.
- Top bar: who is signed in, **Password** (change your own) and **Sign out**.
- **Forgot password?** on the sign-in screen emails a reset link (needs SMTP, see above).

**What each role may do** is enforced by the database (row level security), not only by the screens:

| | Admin | Manager | Sales Rep |
|---|---|---|---|
| See and change records | all | all | only their own leads, contacts, accounts, deals, quotes, proformas, invoices, cases, tasks, meetings, calls (and notes/files on them); everything else read |
| Automation, templates, web forms, pipelines, targets, scoring | ✓ | ✓ | read only |
| Company details, custom fields, users and roles | ✓ | — | — |

People with a temporary password, or who were removed, get no data at all.

**The CRM engine.** The original page builds every screen from HTML strings and handles clicks
through `data-act` attributes. That code is kept in `client/src/legacy/crmEngine.ts` with a few
small changes: data and templates come from `shared/`, `boot()` is exported, and hooks for the
signed-in account (password, reset, remove). It has `// @ts-nocheck`: it is the original JavaScript.
If the server can't be reached, the CRM opens in the original preview mode (nothing saved).

**Interaction layer (`client/src/ux/`, `client/src/styles/fluid.css`).** Motion and gestures
follow [apple-design/SKILL.md](apple-design/SKILL.md) and sit on top of the engine's DOM.
They never change what the engine does.

- `spring.ts`: interruptible springs with Apple's damping/response parameters. Every animation
  starts from the on-screen value and velocity, so nothing jumps when it is interrupted.
- `gesture.ts`: velocity tracking, momentum projection, rubber-banding, haptics.
- `fluid.ts`:
  - Dialogs, menus, search results and toasts spring in from the control that opened them and
    leave the same way.
  - On phones, dialogs are bottom sheets you can drag down to close.
  - Under 820 px the sidebar is a drawer: drag it, flick it, or swipe in from the left edge.
  - A highlight slides between modules in the sidebar.
  - Dropped kanban cards settle into place from where you let go.
  - The top bar shows a shadow only while content scrolls under it.
- `fluid.css`:
  - Instant press feedback, frosted menus, toasts and table headers, and a blurred dialog backdrop.
  - Size-specific letter-spacing and aligned (tabular) numbers.
  - Support for reduce motion, reduce transparency and increased contrast.

**Tailwind / shadcn.** Tailwind's CSS reset (preflight) is turned off and no global shadcn base
styles are applied, so they cannot change the original look. shadcn/ui is set up for new
screens: its theme variables use the HEXAENNEA colours.

## Not included

- **Sending email through Gmail.** The original did this through Claude's Gmail connector. The Email
  dialog shows the original "not available" message, and **Open in mail app** works as before.
- **Locked out:** if the only admin can't sign in and email isn't set up, reset their password in the
  Supabase dashboard (Authentication → Users → the user → Send password recovery / or set one).
