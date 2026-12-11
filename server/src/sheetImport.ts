import crypto from "node:crypto";
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { admin } from "./supabase.js";
import { rateLimit } from "./security.js";
import { EMAIL_RE, LeadIntake, putDocs, toLocalDT, type Doc } from "./leads.js";

/**
 * POST /api/import/leads — the Google Sheet sync (scripts/google-sheet-sync.gs) sends the
 * day's leads here. Needs the SHEET_IMPORT_KEY as a Bearer token: that key can only
 * create leads, nothing else.
 *
 * Body: { leads: [{ created_time, ad_name, full_name, phone_number, email, city,
 *                   post_code, state, id? }], dryRun?: true }
 *
 * Values are kept as sent (only Meta's "p:" / "z:" prefixes are removed). A lead whose
 * phone, email or Meta lead id is already in the CRM, or earlier in the same batch, is
 * skipped as a duplicate, so sending the same rows twice never creates copies.
 * dryRun answers the same way without saving anything.
 */

const MAX_ROWS = 1000;
const NOT_A_STATE = /^(invalid pin|lookup failed|multiple states|not found)$/i;
const LEAD_SOURCE = "Social Media"; // Facebook / Instagram lead ads

const key = () => process.env.SHEET_IMPORT_KEY?.trim() || "";
function sameText(a: string, b: string) {
  const x = crypto.createHash("sha256").update(a).digest(), y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
}
const digits10 = (p: unknown) => String(p ?? "").replace(/\D/g, "").slice(-10);
const text = (v: unknown, max = 300) => (typeof v === "string" || typeof v === "number" ? String(v) : "").trim().slice(0, max);

class Bad extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }

type Result = { row: number; status: "created" | "duplicate" | "skipped"; reason?: string; name?: string; owner?: string };

/** Phone numbers, emails and Meta ids of every lead already in the CRM. */
async function existingKeys() {
  const phones = new Set<string>(), emails = new Set<string>(), metaIds = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin().from("leads")
      .select("phone, mobile, email, metaLeadId:meta_lead_id")
      .order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Record<string, string | null>[]) {
      for (const p of [r.phone, r.mobile]) { const d = digits10(p); if (d.length === 10) phones.add(d); }
      if (r.email) emails.add(r.email.trim().toLowerCase());
      if (r.metaLeadId) metaIds.add(r.metaLeadId);
    }
    if ((data ?? []).length < 1000) break;
  }
  return { phones, emails, metaIds };
}

export function sheetImportRouter(): Router {
  const r = Router();
  r.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  r.use(express.json({ limit: "1mb" }));
  r.post("/leads", rateLimit(20, 60_000), (req: Request, res: Response, next: NextFunction) => {
    handle(req).then(out => res.json(out)).catch(next);
  });
  r.use((_req, res) => { res.status(404).json({ code: "not_found", message: "Not found" }); });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  r.use((err: { status?: number; code?: string; message?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof Bad) { res.status(err.status).json({ code: err.code, message: err.message }); return; }
    if (err?.status && err.status < 500) { res.status(400).json({ code: "bad_request", message: "That request couldn't be read." }); return; }
    console.error(err);
    res.status(500).json({ code: "server_error", message: "Something went wrong. Please try again." });
  });
  return r;
}

async function handle(req: Request) {
  const k = key();
  if (!k) throw new Bad(503, "not_set_up", "SHEET_IMPORT_KEY isn't set on the server.");
  const token = /^Bearer (.+)$/.exec(req.get("Authorization") ?? "")?.[1] ?? "";
  if (!token || !sameText(token, k)) throw new Bad(401, "bad_key", "The import key isn't right.");

  const rows = req.body?.leads;
  if (!Array.isArray(rows)) throw new Bad(400, "bad_request", "Send { leads: [...] }.");
  if (rows.length > MAX_ROWS) throw new Bad(400, "too_many", `Send at most ${MAX_ROWS} leads at a time.`);
  const dryRun = req.body?.dryRun === true;

  const seen = await existingKeys();
  const intake = dryRun ? null : await LeadIntake.load();
  const results: Result[] = []; const leads: Doc[] = []; const tasks: Doc[] = [];
  const inBatch = new Map<string, number>(); // phone / email / id → sheet row, for this request

  for (let i = 0; i < rows.length; i++) {
    const row = (rows[i] && typeof rows[i] === "object" ? rows[i] : {}) as Record<string, unknown>;
    const n = Number(row.row) || i + 2; // the sheet row number, when the script sends it
    const name = text(row.full_name, 200);
    const phone = text(row.phone_number, 40).replace(/^p:\s*/i, "");
    let email = text(row.email, 200);
    if (/<test lead/i.test(name + phone)) { results.push({ row: n, status: "skipped", reason: "Meta test lead" }); continue; }
    if (!name) { results.push({ row: n, status: "skipped", reason: "No name" }); continue; }
    if (email && !EMAIL_RE.test(email)) email = "";

    const metaId = text(row.id, 80);
    const p10 = digits10(phone), em = email.toLowerCase();
    const keys: [string, string][] = [];
    if (metaId) keys.push(["Meta lead id", "i:" + metaId]);
    if (p10.length === 10) keys.push(["phone", "p:" + p10]);
    if (em) keys.push(["email", "e:" + em]);
    const twin = keys.find(([, k]) => inBatch.has(k));
    const old = (metaId && seen.metaIds.has(metaId)) ? "Meta lead id" : (p10.length === 10 && seen.phones.has(p10)) ? "phone" : (em && seen.emails.has(em)) ? "email" : "";
    if (old) { results.push({ row: n, status: "duplicate", reason: `Same ${old} as a lead already in the CRM`, name }); continue; }
    if (twin) { results.push({ row: n, status: "duplicate", reason: `Same ${twin[0]} as row ${inBatch.get(twin[1])} of the sheet`, name }); continue; }
    for (const [, k] of keys) inBatch.set(k, n);

    const state = text(row.state, 80);
    const rec: Doc = {
      fullName: name, adName: text(row.ad_name, 200), phone, email,
      city: text(row.city, 120), zip: text(row.post_code, 20).replace(/^z:\s*/i, ""),
      state: NOT_A_STATE.test(state) ? "" : state, country: "India",
      leadCreatedAt: toLocalDT(text(row.created_time, 40)),
      leadSource: LEAD_SOURCE, leadStatus: "Not Contacted",
      ...(metaId ? { metaLeadId: metaId } : {}),
    };
    for (const f of Object.keys(rec)) if (rec[f] === "") delete rec[f];
    if (intake) tasks.push(...await intake.prepare(rec, "Imported from the Google Sheet", "Sheet sync", { assign: false })); // Leads → Auto-assign shares them out
    leads.push(rec);
    results.push({ row: n, status: "created", name, ...(rec.owner ? { owner: String(rec.owner) } : {}) });
  }

  if (intake && leads.length) {
    await putDocs("leads", leads);
    await putDocs("tasks", tasks);
    await intake.finish();
  }
  const count = (s: Result["status"]) => results.filter(x => x.status === s).length;
  return { dryRun, created: count("created"), duplicates: count("duplicate"), skipped: count("skipped"), results };
}
