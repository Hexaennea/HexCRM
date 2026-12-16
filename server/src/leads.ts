import crypto from "node:crypto";
import { admin } from "./supabase.js";

/**
 * Creating leads on the server (website forms, the Google Sheet sync) the way the app
 * does: auto-assignment (matching rule first, then round robin) and the workflows that
 * fire on "create". Scores are computed live by the app, so nothing is needed for them.
 */

export type Doc = Record<string, unknown>;
type Cond = { field?: string; op?: string; value?: unknown };

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const NUMERIC = new Set(["number", "currency", "percent"]);

/** The CRM stores times as local wall-clock text; Vercel's clock runs in UTC. */
const TZ = () => process.env.APP_TIMEZONE?.trim() || "Asia/Kolkata";
function localParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ(), year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
}
export const nowStr = () => { const p = localParts(); return `${p.date}T${p.time}`; };
/** "2026-12-10T00:05:14-05:00" → "2026-12-10T10:35" in the CRM's timezone; text without a zone is kept. */
export function toLocalDT(raw: string): string {
  const s = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) return "";
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) return s.replace(" ", "T").slice(0, 16);
  const d = new Date(s); if (isNaN(d.getTime())) return "";
  const p = localParts(d); return `${p.date}T${p.time.slice(0, 5)}`;
}
const addDays = (date: string, n: number) => {
  const d = new Date(date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
export const uid = (p: string) => p + Date.now().toString(36).slice(-5) + crypto.randomBytes(4).toString("hex").slice(0, 5);

/** One record in the app's shape (each module has its own table; see migration 0005). */
export async function getDoc(col: string, id: string): Promise<Doc | null> {
  const { data, error } = await admin().rpc("crm_docs", { p_col: col, p_ids: [id] });
  if (error) throw new Error(error.message);
  return ((data as { doc: Doc }[])[0]?.doc) ?? null;
}
export async function getDocs(col: string): Promise<Doc[]> {
  const out: Doc[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin().rpc("crm_docs", { p_col: col, p_from: from, p_limit: 1000 });
    if (error) throw new Error(error.message);
    out.push(...(data as { id: string; doc: Doc }[]).map(r => ({ ...r.doc, id: r.id })));
    if ((data as unknown[]).length < 1000) return out;
  }
}
/** Saves records (columns, line items, history) in batches of 200, each batch all or nothing. */
export async function putDocs(col: string, docs: Doc[]) {
  for (let i = 0; i < docs.length; i += 200) {
    const rows = docs.slice(i, i + 200).map(d => { const { id, ...doc } = d; return { id: String(id), doc }; });
    const { error } = await admin().rpc("crm_put_many", { p_col: col, p_rows: rows });
    if (error) throw new Error(error.message);
  }
}

/** Settings, workflows and names loaded once, so a batch of leads costs a few queries. */
export class LeadIntake {
  private names = new Map<string, string>();
  private settingsChanged = false;
  private constructor(public settings: Doc, private workflows: Doc[], private fallbackOwner: string) {}

  static async load(): Promise<LeadIntake> {
    const settings = (await getDoc("config", "settings")) ?? {};
    const wfs = await getDocs("workflows");
    const { data: adm } = await admin().from("members").select("name").eq("active", true).eq("role", "Admin").order("created_at").limit(1);
    return new LeadIntake(settings, wfs, (adm?.[0]?.name as string) ?? "");
  }

  /** Field types: a few built-in lead fields plus the lead custom fields from Settings → Fields. */
  types(): Record<string, string> {
    const t: Record<string, string> = { email: "email", phones: "phones", trucks: "number", devices: "number", annualRevenue: "currency", description: "textarea" };
    for (const f of ((this.settings.customFields as Record<string, Doc[]>)?.leads ?? [])) if (f?.k) t[String(f.k)] = String(f.t || "text");
    return t;
  }

  private async condMatch(rec: Doc, c: Cond | undefined) {
    if (!c || !c.field) return true;
    let raw: unknown = rec[c.field];
    if (c.field === "fullName" || c.field === "firstName" || c.field === "lastName") raw = rec.fullName;
    if ((c.field === "campaignId" || c.field === "productId") && raw) {
      const key = `${c.field}:${raw}`;
      if (!this.names.has(key)) this.names.set(key, String((await getDoc(c.field === "campaignId" ? "campaigns" : "products", String(raw)))?.name ?? ""));
      raw = this.names.get(key);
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

  /**
   * Fills in owner, timeline and workflow changes on a new lead; returns the tasks to create.
   * With { assign: false } the lead is left without an owner (the Leads → Auto-assign button
   * shares the day's leads out by state and language later).
   */
  async prepare(rec: Doc, createdMsg: string, by: string, opts: { assign?: boolean } = {}): Promise<Doc[]> {
    const now = nowStr();
    rec.id ??= uid("lea");
    rec.createdAt = now; rec.updatedAt = now;
    rec.timeline = [{ at: now, by, msg: createdMsg }];

    const users = (Array.isArray(this.settings.users) ? this.settings.users : []) as string[];
    const userStatus = (this.settings.userStatus as Record<string, string> | undefined) ?? {};
    const isActive = (u: string) => userStatus[u] !== "Inactive";
    const assign = (this.settings.assign as Record<string, Doc> | undefined)?.leads;
    let owner = "";
    if (opts.assign !== false && assign && assign.mode !== "off") {
      for (const x of (assign.rules as (Cond & { user?: string })[]) ?? []) {
        if (x.user && users.includes(x.user) && isActive(x.user) && await this.condMatch(rec, x)) { owner = x.user; break; }
      }
      const pool = ((assign.users as string[]) ?? []).filter(u => users.includes(u) && isActive(u));
      if (!owner && pool.length) {
        const i = (Number(assign.next) || 0) % pool.length;
        owner = pool[i];
        this.settings = { ...this.settings, assign: { ...(this.settings.assign as Doc), leads: { ...assign, next: i + 1 } } };
        this.settingsChanged = true;
      }
    }
    if (opts.assign === false) delete rec.owner;
    else rec.owner = owner || this.fallbackOwner;

    const types = this.types(); const tasks: Doc[] = [];
    for (const w of this.workflows) {
      if (!w.active || w.module !== "leads" || !["create", "create_or_edit"].includes(String(w.trigger))) continue;
      if (!await this.condMatch(rec, w.condition as Cond)) continue;
      (rec.timeline as Doc[]).push({ at: nowStr(), by: "Workflow", msg: `Workflow "${w.name}" executed` });
      for (const a of (w.actions as Doc[]) ?? []) {
        if (a.type === "field" && a.field) {
          const k = String(a.field);
          rec[k] = NUMERIC.has(types[k] ?? "") ? Number(a.value) : a.value;
        }
        if (a.type === "task") {
          const t = nowStr();
          tasks.push({
            id: uid("tas"), subject: String(a.subject ?? "Follow up"), dueDate: addDays(t.slice(0, 10), Number(a.dueDays) || 0),
            priority: a.priority || "Normal", status: "Not Started", owner: rec.owner, relatedModule: "leads", relatedId: rec.id,
            description: `Created by workflow rule "${w.name}"`, createdAt: t, updatedAt: t,
            timeline: [{ at: t, by: "Workflow", msg: `Created by workflow "${w.name}"` }],
          });
        }
      }
    }
    if (rec.owner === "") delete rec.owner;
    return tasks;
  }

  /** Saves the round-robin position, once per batch. */
  async finish() {
    if (!this.settingsChanged) return;
    const latest = (await getDoc("config", "settings")) ?? {};
    const doc = { ...latest, assign: { ...(latest.assign as Doc), leads: (this.settings.assign as Doc).leads } };
    const { error } = await admin().rpc("crm_put", { p_col: "config", p_id: "settings", p_doc: doc });
    if (error) throw new Error(error.message);
    this.settingsChanged = false;
  }
}
