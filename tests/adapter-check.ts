// Checks the browser's database adapter (client/src/platform/host.ts) against the real
// database: load, ordered saves, line items, live updates between two "tabs", deletes.
// Uses only records whose ids start with "qa-adapter-" and deletes them at the end.
// Usage: npx tsx --env-file=.env tests/adapter-check.ts
import { createClient } from "@supabase/supabase-js";
import { createDb } from "../client/src/platform/host.ts";

const sb = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c: unknown, label: string, extra = "") => { if (c) pass++; else fail++; console.log(`${c ? "  ✓" : "  ✗"} ${label}${extra ? "  " + extra : ""}`); };
type Snap = { docs: { id: string; data(): Record<string, unknown> | undefined }[] };
const first = (db: ReturnType<typeof createDb>, col: string) => new Promise<Snap>(res => { const off = db.collection(col).onSnapshot((s: Snap) => { off(); res(s); }); });

const A = createDb(sb()), B = createDb(sb());
const ids = { acc: "qa-adapter-acc", con: "qa-adapter-con", quo: "qa-adapter-quo" };
try {
  const inv = await first(A, "invoices");
  ok(inv.docs.length >= 9, `tab A loaded invoices (${inv.docs.length})`);
  const set = await first(A, "config");
  ok(set.docs.some(d => d.id === "settings" && d.data()?.company !== undefined), "tab A loaded settings");
  await first(B, "accounts");

  let seen: Record<string, unknown> | undefined;
  B.doc(`accounts/${ids.acc}`).onSnapshot((s: { data(): Record<string, unknown> | undefined }) => { seen = s.data(); });

  // fired without waiting, like the engine does: the queue must keep them in order
  const now = new Date().toISOString().slice(0, 19);
  const p1 = A.doc(`accounts/${ids.acc}`).set({ name: "QA Adapter Account", city: "Chennai", createdAt: now, updatedAt: now });
  const p2 = A.doc(`contacts/${ids.con}`).set({ lastName: "Adapter", accountId: ids.acc, createdAt: now, updatedAt: now });
  const p3 = A.doc(`quotes/${ids.quo}`).set({ subject: "QA Adapter Quote", accountId: ids.acc, contactId: ids.con,
    items: [{ name: "Widget", qty: 3, price: 99.5 }], timeline: [{ at: now, by: "QA", msg: "Record created" }] });
  await Promise.all([p1, p2, p3]);
  ok(true, "three linked records saved in order");

  const { data } = await sb().rpc("crm_docs", { p_col: "contacts", p_ids: [ids.con] });
  ok((data as { doc: { accountId?: string } }[])[0]?.doc.accountId === ids.acc, "contact kept its link to the account (no out-of-order save)");
  const { data: q } = await sb().rpc("crm_docs", { p_col: "quotes", p_ids: [ids.quo] });
  const qd = (q as { doc: { items?: { qty: number }[]; timeline?: unknown[] } }[])[0]?.doc;
  ok(qd?.items?.[0]?.qty === 3 && qd?.timeline?.length === 1, "quote line item and history saved");

  for (let i = 0; i < 40 && !seen; i++) await wait(250);
  ok(seen?.name === "QA Adapter Account", "tab B received the new account live");

  await A.doc(`quotes/${ids.quo}`).delete();
  await A.doc(`contacts/${ids.con}`).delete();
  await A.doc(`accounts/${ids.acc}`).delete();
  for (let i = 0; i < 40 && seen; i++) await wait(250);
  ok(!seen, "tab B saw the delete live");

  let err: { code?: string } | null = null;
  await A.doc(`quotes/qa-adapter-bad`).set({ subject: "Bad", items: [{ qty: -2, price: 1 }] }).catch(e => { err = e; });
  ok((err as { code?: string } | null)?.code === "failed_check", "a refused save reports a readable error", (err as { code?: string } | null)?.code);
} catch (e) {
  fail++; console.log("  ✗ STOPPED:", e);
} finally {
  const c = sb();
  for (const [col, id] of [["quotes", ids.quo], ["contacts", ids.con], ["accounts", ids.acc], ["quotes", "qa-adapter-bad"]])
    await c.rpc("crm_delete", { p_col: col, p_id: id });
  console.log(`\n${pass} passed, ${fail} failed — QA records removed.`);
  process.exit(fail ? 1 : 0);
}
