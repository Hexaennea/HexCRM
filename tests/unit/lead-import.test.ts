// The valid-lead import (POST /api/import/leads) against a fake database: no network,
// no Supabase project. Run: npx tsx tests/unit/lead-import.test.ts
import type { AddressInfo } from "node:net";

process.env.SUPABASE_URL = "http://fake-db.local";
process.env.SUPABASE_SECRET_KEY = "test-secret";
process.env.SUPABASE_PUBLISHABLE_KEY = "test-public";
process.env.SHEET_IMPORT_KEY = "test-import-key";

// fake PostgREST: the leads table (as the app's documents), settings, workflows, members
type Lead = Record<string, unknown>;
const leads = new Map<string, Lead>();
// a lead imported before the Sheet sent ids: matched by phone or email only
leads.set("old1", { id: "old1", fullName: "Old Lead", phone: "+919876500001", email: "old@x.in" });
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.host !== "fake-db.local") return realFetch(input, init);
  const path = url.pathname.replace(/^\/rest\/v1\//, "");
  if (path === "leads") { // existingKeys(): every lead's phone, mobile, email, Meta id
    const from = Number((url.searchParams.get("offset") ?? new Headers(init?.headers).get("Range")?.split("-")[0]) || 0);
    const all = [...leads.values()].map(l => ({ phone: l.phone ?? null, mobile: null, email: l.email ?? null, metaLeadId: l.metaLeadId ?? null }));
    return Response.json(all.slice(from, from + 1000));
  }
  if (path === "members") return Response.json([{ name: "Ashwath" }]);
  if (path === "rpc/crm_docs") {
    const body = JSON.parse(String(init?.body));
    return Response.json(body.p_col === "config" ? [{ id: "settings", doc: { users: [] } }] : []);
  }
  if (path === "rpc/crm_put_many") {
    const body = JSON.parse(String(init?.body)) as { p_col: string; p_rows: { id: string; doc: Lead }[] };
    if (body.p_col === "leads") for (const r of body.p_rows) leads.set(r.id, { id: r.id, ...r.doc });
    return Response.json(null);
  }
  if (path === "rpc/crm_put") return Response.json(null);
  return new Response(JSON.stringify({ message: "unexpected " + path }), { status: 500 });
}) as typeof fetch;

const { default: app } = await import("../../server/src/app.ts");
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/import/leads`;
const post = async (body: unknown, key = "test-import-key") => {
  const r = await realFetch(base, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

let failed = 0;
const check = (ok: unknown, what: string) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };
type Res = { row: number; status: string; reason?: string };
const byRow = (b: { results: Res[] }) => Object.fromEntries(b.results.map(r => [r.row, r]));

// the batch the Apps Script sends: one new, one already in the CRM (by phone), one skipped
const mixed = [
  { row: 12, source_lead_id: "l:5001", created_time: "2026-12-16T09:00:00+05:30", ad_name: "Ad", full_name: "New Person", phone_number: "+919800000012", email: "new@x.in", city: "Chennai", post_code: "600001", state: "Tamil Nadu" },
  { row: 15, source_lead_id: "l:5002", full_name: "Old Lead Again", phone_number: "+919876500001", post_code: "600002", state: "Tamil Nadu" },
  { row: 19, source_lead_id: "l:5003", full_name: "", phone_number: "+919800000019", post_code: "600003" },
];

check((await post({ leads: mixed }, "wrong")).status === 401, "wrong key is refused");

const dry = await post({ leads: mixed, dryRun: true });
check(dry.status === 200 && dry.body.dryRun === true, "dry run answers 200");
check(dry.body.created === 1 && dry.body.duplicates === 1 && dry.body.skipped === 1, `dry run counts 1/1/1 (got ${dry.body.created}/${dry.body.duplicates}/${dry.body.skipped})`);
check(leads.size === 1, "dry run saves nothing");

const first = await post({ leads: mixed });
const r1 = byRow(first.body);
check(first.status === 200 && first.body.created === 1 && first.body.duplicates === 1 && first.body.skipped === 1, "mixed batch: created 1, duplicate 1, skipped 1");
check(Number.isInteger(first.body.created) && first.body.created + first.body.duplicates + first.body.skipped === mixed.length, "counts are numbers and cover every row sent");
check(r1[12]?.status === "created" && r1[15]?.status === "duplicate" && r1[19]?.status === "skipped", "results echo the Sheet row numbers 12 / 15 / 19 with their status");
check(/phone/.test(r1[15]?.reason ?? "") && /name/i.test(r1[19]?.reason ?? ""), "duplicate and skipped rows carry a reason");
// what the Apps Script marks MIGRATED: created or duplicate rows only
const migrated = first.body.results.filter((r: Res) => ["created", "duplicate"].includes(r.status)).map((r: Res) => r.row);
check(JSON.stringify(migrated) === "[12,15]", `only rows 12 and 15 would be marked MIGRATED (got ${JSON.stringify(migrated)})`);

const saved = [...leads.values()].find(l => l.fullName === "New Person");
check(saved?.metaLeadId === "l:5001", `source_lead_id is stored on the lead (got ${JSON.stringify(saved?.metaLeadId)})`);
check(!saved?.owner && saved?.leadStatus === "Not Contacted", "arrives without an owner (Auto-assign shares it out later)");

// someone works on the lead, then the Sheet sends it again with a different phone and email
leads.set(String(saved!.id), { ...saved, owner: "H.Akash", leadStatus: "Engaged", phone: "+919811111111", email: "changed@x.in" });
const again = await post({ leads: [{ ...mixed[0], phone_number: "+919822222222", email: "other@x.in" }] });
check(again.body.created === 0 && again.body.duplicates === 1 && /lead id/i.test(again.body.results[0].reason ?? ""), "repeat import recognised by source_lead_id alone");
const kept = leads.get(String(saved!.id))!;
check(kept.owner === "H.Akash" && kept.leadStatus === "Engaged", "repeat import keeps assignment, status and edits");

// in-batch repeat
const twice = await post({ leads: [mixed[0], { ...mixed[0], row: 30 }].map((x, i) => ({ ...x, source_lead_id: "l:6000", phone_number: "+91980000003" + i, email: "" })) });
check(twice.body.created === 1 && twice.body.duplicates === 1 && /row 12/.test(byRow(twice.body)[30]?.reason ?? ""), "same source_lead_id twice in one batch: second is a duplicate naming the row");
check((await post({ nope: 1 })).status === 400, "malformed body refused");

server.closeAllConnections();
await new Promise(done => server.close(() => done(null)));
console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
process.exitCode = failed ? 1 : 0;
