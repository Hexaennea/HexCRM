import crypto from "node:crypto";
import { Router, type Request, type Response, type NextFunction, type RequestHandler } from "express";
import { admin, config, publicClient } from "./supabase.js";
import { rateLimit } from "./security.js";

/**
 * The few actions that need Supabase's secret key. Everything else (records,
 * live updates, files, sign-in) goes from the browser straight to Supabase,
 * where row level security applies the CRM's role rules.
 *
 *   GET  /api/config            public Supabase URL + publishable key for the browser
 *   GET  /api/setup             { needed } — true until the first admin exists
 *   POST /api/setup             create the first admin (only while there is nobody)
 *   POST /api/members           admin: add a teammate → temporary password
 *   POST /api/members/reset     admin: new temporary password for a teammate
 *   POST /api/members/role      admin: change a teammate's role
 *   POST /api/members/remove    admin: remove a teammate (blocks their sign-in)
 *   POST /api/members/profile   admin: a teammate's spoken languages and the states they cover
 *   POST /api/me/password       change your own password (checks the current one)
 *   POST /api/web-form?form=id  public: website form submissions → new lead (see webform.ts)
 *   POST /api/import/leads      Google Sheet sync, needs SHEET_IMPORT_KEY (see sheetImport.ts)
 *   GET  /api/email/status      signed in: is SMTP email sending set up? (see email.ts)
 *   POST /api/email/send        signed in: send an email through the configured SMTP account
 */

export type Role = "Admin" | "Manager" | "Sales Rep" | "Marketing";
const ROLES: Role[] = ["Admin", "Manager", "Sales Rep", "Marketing"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;
const BANNED = "876000h"; // ~100 years: how Supabase blocks a sign-in

interface Member {
  user_id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  must_change: boolean;
  languages: string[];
  states: string[];
}
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { member?: Member; userId?: string; userEmail?: string }
  }
}

export class Fail extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
/** Optional SETUP_CODE: when set, creating the first admin also needs this code. */
const setupCode = () => process.env.SETUP_CODE?.trim() || "";
function sameText(a: string, b: string) {
  const x = crypto.createHash("sha256").update(a).digest(), y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
}
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** Languages a teammate can speak (keep in step with LANGUAGES in client/src/legacy/crmEngine.ts). */
const LANGUAGES = ["English", "Hindi", "Bengali", "Marathi", "Telugu", "Tamil", "Gujarati", "Urdu", "Kannada", "Odia",
  "Malayalam", "Punjabi", "Assamese", "Maithili", "Bhojpuri", "Rajasthani", "Bhili", "Santali", "Kashmiri", "Nepali",
  "Gondi", "Sindhi", "Konkani", "Dogri", "Khandeshi", "Kurukh", "Tulu", "Manipuri", "Bodo", "Khasi"];
/** A teammate's languages and states from a request; left out when the request doesn't mention them. */
function profileOf(body: Record<string, unknown> | undefined) {
  const out: { languages?: string[]; states?: string[] } = {};
  if (body && "languages" in body) {
    const a = Array.isArray(body.languages) ? body.languages : [];
    if (!a.every(l => LANGUAGES.includes(String(l)))) throw new Fail(400, "bad_language", `Languages can be ${LANGUAGES.join(", ")}.`);
    out.languages = LANGUAGES.filter(l => a.includes(l)); // known order, no repeats
  }
  if (body && "states" in body) {
    const a = Array.isArray(body.states) ? body.states : [];
    if (a.length > 40 || !a.every(x => typeof x === "string" && x.trim() && x.length <= 80)) throw new Fail(400, "bad_state", "Pick states from the list.");
    out.states = [...new Set(a.map(x => String(x).trim()))];
  }
  return out;
}

/** Readable temporary password, e.g. "kp7w-m3xa-h9rt". */
function tempPassword(): string {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  const pick = () => abc[crypto.randomInt(abc.length)];
  return Array.from({ length: 3 }, () => Array.from({ length: 4 }, pick).join("")).join("-");
}

async function members(): Promise<Member[]> {
  const { data, error } = await admin().from("members").select("*");
  if (error) throw new Fail(500, "db_error", error.message);
  return data as Member[];
}
async function memberByName(name: string): Promise<Member | undefined> {
  const { data, error } = await admin().from("members").select("*").eq("name", name).maybeSingle();
  if (error) throw new Fail(500, "db_error", error.message);
  return (data ?? undefined) as Member | undefined;
}
async function updateMember(userId: string, patch: Partial<Member>) {
  const { error } = await admin().from("members").update(patch).eq("user_id", userId);
  if (error) throw new Fail(500, "db_error", error.message);
}
async function findAuthUserByEmail(email: string) {
  // the admin API has no lookup by email; teams are small, so page through
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin().auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Fail(400, "auth_error", error.message);
    const hit = data.users.find(u => u.email?.toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 200) return undefined;
  }
  return undefined;
}

/** Bearer token → signed-in Supabase user, and their member row if any. */
export const signedIn: RequestHandler = async (req, _res, next) => {
  try {
    const token = /^Bearer (.+)$/.exec(req.get("Authorization") ?? "")?.[1];
    if (!token) throw new Fail(401, "unauthenticated", "Please sign in.");
    const { data, error } = await admin().auth.getUser(token);
    if (error || !data.user) throw new Fail(401, "unauthenticated", "Your session has ended. Please sign in again.");
    req.userId = data.user.id;
    req.userEmail = data.user.email ?? "";
    const { data: m } = await admin().from("members").select("*").eq("user_id", data.user.id).maybeSingle();
    req.member = (m ?? undefined) as Member | undefined;
    next();
  } catch (e) { next(e); }
};
const adminOnly: RequestHandler = (req, _res, next) => {
  const m = req.member;
  if (!m || !m.active || m.must_change || m.role !== "Admin") { next(new Fail(403, "forbidden", "Only admins can do that.")); return; }
  next();
};
export const wrap = (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => { fn(req, res).catch(next); };

async function assertAnotherAdmin(exceptUserId: string) {
  const admins = (await members()).filter(m => m.active && m.role === "Admin" && m.user_id !== exceptUserId);
  if (!admins.length) throw new Fail(400, "last_admin", "The CRM needs at least one admin. Make someone else an admin first.");
}

export function apiRouter(): Router {
  const r = Router();

  r.get("/config", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ url: config.url, publishableKey: config.publishableKey });
  });

  r.get("/setup", wrap(async (_req, res) => {
    const { count, error } = await admin().from("members").select("*", { count: "exact", head: true });
    if (error) throw new Fail(500, "db_error", error.message);
    res.set("Cache-Control", "no-store").json({ needed: (count ?? 0) === 0, codeRequired: !!setupCode() });
  }));

  // First run: the first admin. The browser then signs in and seeds the settings.
  r.post("/setup", rateLimit(10, 60_000), wrap(async (req, res) => {
    const name = str(req.body?.name, 80), email = str(req.body?.email).toLowerCase(), password = String(req.body?.password ?? "");
    if (!name) throw new Fail(400, "bad_name", "Enter your full name.");
    if (!EMAIL_RE.test(email)) throw new Fail(400, "bad_email", "Enter a valid email address.");
    if (password.length < MIN_PASSWORD) throw new Fail(400, "weak_password", `Use at least ${MIN_PASSWORD} characters.`);
    const code = setupCode();
    if (code && !sameText(String(req.body?.code ?? ""), code)) throw new Fail(403, "bad_setup_code", "That setup code isn't right.");
    if ((await members()).length) throw new Fail(409, "already_set_up", "This CRM already has an admin. Please sign in.");
    // only one setup can ever get past here, even if two arrive at the same moment
    const claim = await admin().from("setup_claims").insert({ id: 1 });
    if (claim.error) throw new Fail(409, "already_set_up", "This CRM is already being set up. Please sign in.");
    try { await createFirstAdmin(name, email, password); }
    catch (e) { await admin().from("setup_claims").delete().eq("id", 1); throw e; }
    res.json({ ok: true });
  }));

  async function createFirstAdmin(name: string, email: string, password: string) {
    const existing = await findAuthUserByEmail(email);
    let userId: string;
    if (existing) {
      const { error } = await admin().auth.admin.updateUserById(existing.id, { password, email_confirm: true, ban_duration: "none", user_metadata: { name } });
      if (error) throw new Fail(400, "auth_error", error.message);
      userId = existing.id;
    } else {
      const { data, error } = await admin().auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
      if (error || !data.user) throw new Fail(400, "auth_error", error?.message ?? "Couldn't create the account.");
      userId = data.user.id;
    }
    const { error } = await admin().from("members").insert({ user_id: userId, name, email, role: "Admin" });
    if (error) throw new Fail(409, "already_set_up", "This CRM already has an admin. Please sign in.");
  }

  r.post("/members", signedIn, adminOnly, wrap(async (req, res) => {
    const name = str(req.body?.name, 80), email = str(req.body?.email).toLowerCase();
    const role = (ROLES.includes(req.body?.role) ? req.body.role : "Sales Rep") as Role;
    const profile = profileOf(req.body);
    if (!name) throw new Fail(400, "bad_name", "Enter a full name.");
    if (!EMAIL_RE.test(email)) throw new Fail(400, "bad_email", "Enter a valid email address.");
    if (!profile.languages?.length || !profile.states?.length) throw new Fail(400, "bad_profile", "Pick the languages they speak and the states they cover.");
    const all = await members();
    const sameName = all.find(m => m.name === name), sameEmail = all.find(m => m.email === email);
    if (sameName?.active) throw new Fail(409, "exists", "Someone with that name is already on the team.");
    if (sameEmail?.active) throw new Fail(409, "exists", "Someone with that email is already on the team.");
    if (sameName && sameEmail && sameName.user_id !== sameEmail.user_id) throw new Fail(409, "exists", "That name and email belong to two different former teammates.");

    const password = tempPassword();
    const back = sameEmail ?? sameName; // a former teammate coming back
    if (back) {
      const { error } = await admin().auth.admin.updateUserById(back.user_id, { email, password, email_confirm: true, ban_duration: "none", user_metadata: { name } });
      if (error) throw new Fail(400, "auth_error", error.message);
      await updateMember(back.user_id, { name, email, role, active: true, must_change: true, ...profile });
    } else {
      let userId: string;
      const existing = await findAuthUserByEmail(email); // e.g. signed up before sign-ups were turned off
      if (existing) {
        const { error } = await admin().auth.admin.updateUserById(existing.id, { password, email_confirm: true, ban_duration: "none", user_metadata: { name } });
        if (error) throw new Fail(400, "auth_error", error.message);
        userId = existing.id;
      } else {
        const { data, error } = await admin().auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
        if (error || !data.user) throw new Fail(400, "auth_error", error?.message ?? "Couldn't create the account.");
        userId = data.user.id;
      }
      const { error } = await admin().from("members").insert({ user_id: userId, name, email, role, must_change: true, ...profile });
      if (error) throw new Fail(500, "db_error", error.message);
    }
    res.json({ password });
  }));

  r.post("/members/reset", signedIn, adminOnly, wrap(async (req, res) => {
    const m = await memberByName(str(req.body?.name, 80));
    if (!m || !m.active) throw new Fail(404, "no_member", "That person isn't on the team.");
    if (m.user_id === req.userId) throw new Fail(400, "self", "Use Password in the top bar to change your own.");
    const password = tempPassword();
    const { error } = await admin().auth.admin.updateUserById(m.user_id, { password });
    if (error) throw new Fail(400, "auth_error", error.message);
    await updateMember(m.user_id, { must_change: true }); // their open pages lose access straight away
    res.json({ password, email: m.email });
  }));

  r.post("/members/profile", signedIn, adminOnly, wrap(async (req, res) => {
    const m = await memberByName(str(req.body?.name, 80));
    if (!m || !m.active) throw new Fail(404, "no_member", "That person isn't on the team.");
    await updateMember(m.user_id, profileOf(req.body));
    res.status(204).end();
  }));

  r.post("/members/role", signedIn, adminOnly, wrap(async (req, res) => {
    const m = await memberByName(str(req.body?.name, 80));
    const role = req.body?.role as Role;
    if (!m || !m.active) throw new Fail(404, "no_member", "That person isn't on the team.");
    if (m.user_id === req.userId) throw new Fail(400, "self", "You can't change your own role.");
    if (!ROLES.includes(role)) throw new Fail(400, "bad_role", "Unknown role.");
    if (m.role === "Admin" && role !== "Admin") await assertAnotherAdmin(m.user_id);
    await updateMember(m.user_id, { role });
    res.status(204).end();
  }));

  r.post("/members/remove", signedIn, adminOnly, wrap(async (req, res) => {
    const m = await memberByName(str(req.body?.name, 80));
    if (!m || !m.active) { res.status(204).end(); return; }
    if (m.user_id === req.userId) throw new Fail(400, "self", "You can't remove yourself.");
    if (m.role === "Admin") await assertAnotherAdmin(m.user_id);
    const { error } = await admin().auth.admin.updateUserById(m.user_id, { ban_duration: BANNED });
    if (error) throw new Fail(400, "auth_error", error.message);
    await updateMember(m.user_id, { active: false });
    res.status(204).end();
  }));

  r.post("/me/password", rateLimit(10, 60_000), signedIn, wrap(async (req, res) => {
    const m = req.member;
    if (!m || !m.active) throw new Fail(403, "no_access", "Your access to this CRM has been removed.");
    const current = String(req.body?.current ?? ""), next = String(req.body?.next ?? "");
    if (next.length < MIN_PASSWORD) throw new Fail(400, "weak_password", `Use at least ${MIN_PASSWORD} characters.`);
    if (next === current) throw new Fail(400, "same_password", "Choose a password different from the current one.");
    const check = await publicClient().auth.signInWithPassword({ email: req.userEmail!, password: current });
    if (check.error) throw new Fail(400, "bad_password", m.must_change ? "That temporary password isn't right." : "Your current password isn't right.");
    // that check opened a session of its own; close it straight away
    if (check.data.session) await admin().auth.admin.signOut(check.data.session.access_token, "local").catch(() => {});
    const { error } = await admin().auth.admin.updateUserById(m.user_id, { password: next });
    if (error) throw new Fail(400, "weak_password", error.message);
    if (m.must_change) await updateMember(m.user_id, { must_change: false });
    res.status(204).end();
  }));

  r.use((_req, res) => { res.status(404).json({ code: "not_found", message: "Not found" }); });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  r.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof Fail && err.status < 500) { res.status(err.status).json({ code: err.code, message: err.message }); return; }
    console.error(err);
    res.status(500).json({ code: "server_error", message: "Something went wrong. Please try again." });
  });
  return r;
}
