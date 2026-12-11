import express, { Router, type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "./security.js";
import { EMAIL_RE, LeadIntake, NUMERIC, getDoc, putDocs, type Doc } from "./leads.js";

/**
 * POST /api/web-form?form=<id> — public endpoint for the web forms you embed on your
 * website (Automation → Web Forms → Embed code). Each submission becomes a new lead,
 * the same way "Preview & test" does in the app (see leads.ts).
 *
 * Only the fields switched on for that form are kept; a hidden "website_url" field
 * catches simple spam bots, and each address may send a few submissions a minute.
 */

const ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;

class Bad extends Error { constructor(public status: number, message: string) { super(message); } }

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
  const intake = await LeadIntake.load();
  const types = intake.types();

  // forms saved before "Full Name" replaced First / Last Name
  const fix = (a: unknown) => [...new Set((Array.isArray(a) ? a : []).map(k => (k === "firstName" || k === "lastName" ? "fullName" : String(k))))];
  const fields = fix(form.fields).filter(k => /^[A-Za-z0-9_]{1,64}$/.test(k) && !["owner", "id", "leadStatus", "rating", "campaignId"].includes(k));
  const required = new Set(fix(form.required));

  const vals: Doc = {};
  for (const k of fields) {
    let raw = body[k];
    if (raw == null && k === "fullName") raw = [body.firstName, body.lastName].filter(Boolean).join(" "); // old embed code on a website
    const t = types[k] || "text";
    const s = (typeof raw === "string" || typeof raw === "number" ? String(raw) : "").trim().slice(0, t === "textarea" ? 5000 : 500);
    if (required.has(k) && !s) throw new Bad(400, "Please fill in all required fields.");
    if (!s) continue;
    if (t === "email" && !EMAIL_RE.test(s)) throw new Bad(400, "Please enter a valid email address.");
    if (NUMERIC.has(t)) { const n = Number(s); if (!Number.isFinite(n)) throw new Bad(400, "Please enter a number where a number is asked for."); vals[k] = n; }
    else if (t === "phones") vals[k] = s.split(/[,;|/\n]+/).map(x => x.trim()).filter(Boolean).slice(0, 10);
    else if (t === "bool") vals[k] = /^(true|yes|on|1)$/i.test(s);
    else vals[k] = s;
  }

  const rec: Doc = {
    ...vals,
    leadSource: String(form.source || "Web Form"), leadStatus: "Not Contacted",
    campaignId: String(form.campaignId || ""), webFormId: formId, country: vals.country || "India",
  };
  const tasks = await intake.prepare(rec, `Captured from web form “${String(form.name ?? "Web form")}”`, "Web form");
  await intake.finish();
  await putDocs("leads", [rec]);
  await putDocs("tasks", tasks);
}
