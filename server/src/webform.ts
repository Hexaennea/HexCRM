import crypto from "node:crypto";
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { admin } from "./supabase.js";
import { rateLimit } from "./security.js";

/**
 * POST /api/web-form?form=<id> — public endpoint for the web forms you embed on your
 * website (Automation → Web Forms → Embed code). Each submission becomes a new lead,
 * the same way "Preview & test" does in the app: auto-assigned (rules first, then round
 * robin) and run through the workflows that fire on "create". Scores are computed live
 * by the app, so nothing is needed for them here.
 *
 * Only the fields switched on for that form are kept; a hidden "website_url" field
 * catches simple spam bots, and each address may send a few submissions a minute.
 */

type Doc = Record<string, unknown>;
type Cond = { field?: string; op?: string; value?: unknown };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;
const NUMERIC = new Set(["number", "currency", "percent"]);
/** Types of the built-in lead fields a web form can show (the rest are plain text). */
const LEAD_TYPES: Record<string, string> = {
  email: "email", phones: "phones", trucks: "number", devices: "number", annualRevenue: "currency", description: "textarea",
};
/** The CRM stores times as local wall-clock text; Vercel's clock runs in UTC. */
const TZ = () => process.env.APP_TIMEZONE?.trim() || "Asia/Kolkata";

function localParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ(), year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
}
const nowStr = () => { const p = localParts(); return `${p.date}T${p.time}`; };
const addDays = (date: string, n: number) => {
  const d = new Date(date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
const uid = (p: string) => p + Date.now().toString(36).slice(-5) + crypto.randomBytes(4).toString("hex").slice(0, 5);

class Bad extends Error { constructor(public status: number, message: string) { super(message); } }

async function getDoc(col: string, id: string): Promise<Doc | null> {
  const { data, error } = await admin().from("records").select("doc").eq("col", col).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.doc as Doc) ?? null;
}
async function putDoc(col: string, id: string, doc: Doc) {
  const { error } = await admin().from("records").upsert({ col, id, doc: { ...doc, id } });
  if (error) throw new Error(error.message);
}

/** Same test as the app's condMatch, on the values a web-form lead can have. */
async function condMatch(rec: Doc, c: Cond | undefined, names: Map<string, string>) {
  if (!c || !c.field) return true;
  let raw: unknown = rec[c.field];
  if (c.field === "fullName" || c.field === "firstName" || c.field === "lastName") raw = rec.fullName;
  if ((c.field === "campaignId" || c.field === "productId") && raw) {
    const key = `${c.field}:${raw}`;
    if (!names.has(key)) names.set(key, String((await getDoc(c.field === "campaignId" ? "campaigns" : "products", String(raw)))?.name ?? ""));
    raw = names.get(key);
  }
  const v = String(Array.isArray(raw) ? raw.join(", ") : raw ?? "").toLowerCase(), t = String(c.value ?? "").toLowerCase();
  switch (c.op) {
    case "is": return v === t;
    case "is not": return v !== t;
    case "contains": return v.includes(t);
    case "is empty": return v === "";
    case "is not empty": return v !== "";
    case ">": return Number(rec[c.field]) > Number(c.value);
    case "<": return Number(rec[c.field]) < Number(c.value);
  }
  return false;
}

async function firstAdmin(): Promise<string> {
  const { data } = await admin().from("members").select("name").eq("active", true).eq("role", "Admin").order("created_at").limit(1);
  return (data?.[0]?.name as string) ?? "";
}

export function webFormRouter(): Router {
  const r = Router();
  // any website may post here (it's your own site embedding the form)
  r.use((req, res, next) => {
    res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", "Cache-Control": "no-store" });
    if (req.method === "OPTIONS") { res.status(204).end(); return; }
    next();
  });
  r.use(express.json({ limit: "20kb" }));

  r.post("/", rateLimit(5, 60_000), (req: Request, res: Response, next: NextFunction) => {
    handle(req).then(() => res.json({ ok: true })).catch(next);
  });
  r.use((_req, res) => { res.status(404).json({ code: "not_found", message: "Not found" }); });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  r.use((err: { status?: number; message?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof Bad) { res.status(err.status).json({ code: "bad_request", message: err.message }); return; }
    if (err?.status && err.status < 500) { res.status(400).json({ code: "bad_request", message: "That submission couldn't be read." }); return; }
    console.error(err);
    res.status(500).json({ code: "server_error", message: "Something went wrong. Please try again." });
  });
  return r;
}

async function handle(req: Request) {
  const formId = String(req.query.form ?? "");
  if (!ID_RE.test(formId)) throw new Bad(404, "Unknown form.");
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  if (String(body.website_url ?? "").trim()) return; // honeypot filled in: a bot — pretend it worked

  const form = await getDoc("webforms", formId);
  if (!form) throw new Bad(404, "This form no longer exists.");
  const settings = (await getDoc("config", "settings")) ?? {};

  // field types: built-in ones plus the lead custom fields from Settings → Fields
  const types: Record<string, string> = { ...LEAD_TYPES };
  for (const f of ((settings.customFields as Record<string, Doc[]>)?.leads ?? [])) if (f?.k) types[String(f.k)] = String(f.t || "text");
  // forms saved before "Full Name" replaced First / Last Name
  const fix = (a: unknown) => [...new Set((Array.isArray(a) ? a : []).map(k => (k === "firstName" || k === "lastName" ? "fullName" : String(k))))];
  const fields = fix(form.fields).filter(k => /^[A-Za-z0-9_]{1,64}$/.test(k) && !["owner", "id", "leadStatus", "rating", "campaignId"].includes(k));
  const required = new Set(fix(form.required));

  const vals: Doc = {};
  for (const k of fields) {
    let raw = body[k];
    if (raw == null && k === "fullName") raw = [body.firstName, body.lastName].filter(Boolean).join(" "); // old embed code on a website
    const s = (typeof raw === "string" || typeof raw === "number" ? String(raw) : "").trim().slice(0, types[k] === "textarea" ? 5000 : 500);
    const t = types[k] || "text";
    if (required.has(k) && !s) throw new Bad(400, "Please fill in all required fields.");
    if (!s) continue;
    if (t === "email" && !EMAIL_RE.test(s)) throw new Bad(400, "Please enter a valid email address.");
    if (NUMERIC.has(t)) { const n = Number(s); if (!Number.isFinite(n)) throw new Bad(400, "Please enter a number where a number is asked for."); vals[k] = n; }
    else if (t === "phones") vals[k] = s.split(/[,;|/\n]+/).map(x => x.trim()).filter(Boolean).slice(0, 10);
    else if (t === "bool") vals[k] = /^(true|yes|on|1)$/i.test(s);
    else vals[k] = s;
  }

  const now = nowStr();
  const name = String(form.name ?? "Web form");
  const rec: Doc = {
    ...vals,
    id: uid("lea"),
    leadSource: String(form.source || "Web Form"), leadStatus: "Not Contacted",
    campaignId: String(form.campaignId || ""), webFormId: formId, country: vals.country || "India",
    createdAt: now, updatedAt: now,
    timeline: [{ at: now, by: "Web form", msg: `Captured from web form “${name}”` }],
  };
  const names = new Map<string, string>();

  // auto-assignment: matching rule first, then round robin through the chosen people
  const users = (Array.isArray(settings.users) ? settings.users : []) as string[];
  const assign = (settings.assign as Record<string, Doc> | undefined)?.leads;
  let owner = "";
  if (assign && assign.mode !== "off") {
    for (const x of (assign.rules as (Cond & { user?: string })[]) ?? []) {
      if (x.user && users.includes(x.user) && await condMatch(rec, x, names)) { owner = x.user; break; }
    }
    const pool = ((assign.users as string[]) ?? []).filter(u => users.includes(u));
    if (!owner && pool.length) {
      const i = (Number(assign.next) || 0) % pool.length;
      owner = pool[i];
      await putDoc("config", "settings", { ...settings, assign: { ...(settings.assign as Doc), leads: { ...assign, next: i + 1 } } });
    }
  }
  rec.owner = owner || await firstAdmin();

  // workflows that fire when a lead is created
  const { data: wfs, error } = await admin().from("records").select("doc").eq("col", "workflows");
  if (error) throw new Error(error.message);
  const tasks: Doc[] = [];
  for (const { doc: w } of (wfs ?? []) as { doc: Doc }[]) {
    if (!w.active || w.module !== "leads" || !["create", "create_or_edit"].includes(String(w.trigger))) continue;
    if (!await condMatch(rec, w.condition as Cond, names)) continue;
    (rec.timeline as Doc[]).push({ at: nowStr(), by: "Workflow", msg: `Workflow "${w.name}" executed` });
    for (const a of (w.actions as Doc[]) ?? []) {
      if (a.type === "field" && a.field) {
        const k = String(a.field);
        rec[k] = NUMERIC.has(types[k] ?? "") ? Number(a.value) : a.value;
      }
      if (a.type === "task") {
        const t = nowStr();
        tasks.push({
          id: uid("tas"), subject: String(a.subject ?? "Follow up"), dueDate: addDays(localParts().date, Number(a.dueDays) || 0),
          priority: a.priority || "Normal", status: "Not Started", owner: rec.owner, relatedModule: "leads", relatedId: rec.id,
          description: `Created by workflow rule "${w.name}"`, createdAt: t, updatedAt: t,
          timeline: [{ at: t, by: "Workflow", msg: `Created by workflow "${w.name}"` }],
        });
      }
    }
  }
  if (rec.owner === "") delete rec.owner;

  await putDoc("leads", String(rec.id), rec);
  for (const t of tasks) await putDoc("tasks", String(t.id), t);
}
