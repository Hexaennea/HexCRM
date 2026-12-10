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

## How it is put together

```
client/                       React + TypeScript (Vite)
  src/main.tsx                connects to Supabase, checks sign-in, mounts the CRM or the sign-in screen
  src/auth/SignIn.tsx         sign in, first-run admin setup, choose/reset password screens
  src/auth/session.ts         sign-in state, the engine's account hooks and dialogs
  src/platform/supabase.ts    the browser's Supabase client (URL + publishable key from /api/config)
  src/platform/host.ts        the engine's data back end: records, live updates, files
  src/legacy/crmEngine.ts     the original CRM script (see below)
  src/components/CrmShell.tsx the original <body> markup as JSX
  src/ux/, styles/fluid.css   interaction layer (motion, gestures, materials)
  src/components/ui/          shadcn/ui components (button, input, label, card)
server/src/                   Express + TypeScript
  api.ts                      admin actions that need the secret key (see the list at the top)
  webform.ts                  public endpoint for website forms → new leads
  supabase.ts                 reads .env, creates the Supabase admin client
  app.ts / index.ts           the Express app / local server
api/index.js                  the same app as a Vercel function
supabase/migrations/          database schema, access rules, triggers, storage bucket
shared/                       default settings and the 23 starter templates (seeded on first sign-in)
```

**Data.** Every CRM record is a row in `public.records` (collection, id, JSON document), which is
the shape the original engine reads and writes, so its screens didn't change. The settings are the
row `config/settings`. Each browser loads what it may see, then follows changes through Supabase
Realtime. Attachments go to the private `attachments` bucket and open through short-lived signed links.

**People and roles.** `public.members` is the team: name, email, role, active, and whether the
person still has a temporary password. The settings' team list and roles are copied from it by a
trigger, so they can't be edited any other way.

- First visit: create the admin account (only possible while there is nobody).
- Admins add people in **Settings → Users & roles** and pass on the temporary password shown; the
  person chooses their own at first sign-in. The 🔒 button gives someone a new temporary password.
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
