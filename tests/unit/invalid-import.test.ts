// The Invalid Leads import (POST /api/import/invalid-leads) against a fake database: no network,
// no Supabase project. Run: npx tsx tests/unit/invalid-import.test.ts
import type { AddressInfo } from "node:net";

process.env.SUPABASE_URL = "http://fake-db.local";
process.env.SUPABASE_SECRET_KEY = "test-secret";
process.env.SUPABASE_PUBLISHABLE_KEY = "test-public";
process.env.SHEET_IMPORT_KEY = "test-import-key";

// fake PostgREST for invalid_leads: select by source_id, insert-ignore-duplicates
const table = new Map<string, Record<string, unknown>>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.host !== "fake-db.local") return realFetch(input, init);
  if (!url.pathname.endsWith("/invalid_leads")) return new Response(JSON.stringify({ message: "unexpected " + url.pathname }), { status: 500 });
  if ((init?.method ?? "GET") === "GET") {
    const ids = /^in\.\((.*)\)$/.exec(url.searchParams.get("source_id") ?? "")?.[1].split(",").map(x => x.replace(/^"|"$/g, "")) ?? [];
    return Response.json(ids.filter(id => table.has(id)).map(id => ({ source_id: id })));
  }
  if (url.searchParams.get("on_conflict") !== "source_id" || !String(new Headers(init?.headers).get("Prefer")).includes("ignore-duplicates")) {
    return new Response(JSON.stringify({ message: "import must insert-ignore on source_id" }), { status: 400 });
  }
  const rows = JSON.parse(String(init?.body)) as Record<string, unknown>[];
  const added = rows.filter(r => !table.has(String(r.source_id)));
  for (const r of added) table.set(String(r.source_id), { ...r, status: "Unassigned", owner_id: null });
  return Response.json(added.map(r => ({ source_id: r.source_id })));
}) as typeof fetch;

const { default: app } = await import("../../server/src/app.ts");
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/import/invalid-leads`;
const post = async (body: unknown, key = "test-import-key") => {
  const r = await realFetch(base, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

let failed = 0;
const check = (ok: unknown, what: string) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };

const sheet = [
  { row: 2, source_id: "l:111", created_time: "2026-12-13T09:15:00+05:30", ad_name: "Ad A", full_name: "Bad Phone", phone_number: "p:98-76", email: "a@x.in", city: "Chennai", post_code: "600001", state: "Tamil Nadu", reasons: "Invalid phone number" },
  { row: 3, source_id: "l:222", created_time: "2026-12-13T10:00:00+05:30", full_name: "No Contact", phone_number: "", post_code: "", state: "Invalid PIN" },
  { row: 4, source_id: "l:111", full_name: "Bad Phone again", phone_number: "123" },
  { row: 5, full_name: "No Id", phone_number: "1" },
  { row: 6, source_id: "l:333", full_name: "<test lead: dummy data>", phone_number: "<test lead>" },
];

check((await post({ leads: sheet }, "wrong")).status === 401, "wrong key is refused");
const dry = await post({ leads: sheet, dryRun: true });
check(dry.status === 200 && dry.body.created === 2 && table.size === 0, "dry run counts without saving");
const first = await post({ leads: sheet });
check(first.body.created === 2 && first.body.duplicates === 1 && first.body.skipped === 2, `batch counts created 2 / duplicate 1 / skipped 2 (got ${first.body.created}/${first.body.duplicates}/${first.body.skipped})`);
check(first.body.created + first.body.duplicates + first.body.skipped === sheet.length, "counts add up to the rows sent");
const byRow = Object.fromEntries((first.body.results as { row: number; status: string; reason?: string }[]).map(r => [r.row, r]));
check(byRow[4].status === "duplicate" && /row 2/.test(byRow[4].reason ?? ""), "same source id twice in one batch: duplicate, names the row");
check(byRow[5].status === "skipped" && /source lead id/i.test(byRow[5].reason ?? ""), "row without a source id is skipped with a reason");
check(byRow[6].status === "skipped" && /test lead/i.test(byRow[6].reason ?? ""), "Meta test lead skipped");
const a = table.get("l:111")!, b = table.get("l:222")!;
check(a.phone_number === "p:98-76" && a.post_code === "600001", "malformed phone kept exactly as received");
check(b.phone_number === "" && b.post_code === "", "blank phone and postcode kept (blank, not dropped)");
check(b.reasons === "Missing phone number; Missing postcode", `reasons worked out when the Sheet sends none (got "${b.reasons}")`);
check(a.reasons === "Invalid phone number", "reasons from the Sheet are used");
check(a.state === "Tamil Nadu" && b.state == null, `the Sheet's "Invalid PIN" note isn't saved as a state (got ${JSON.stringify(b.state)})`);
check(a.lead_created_at === "2026-12-13T09:15" && a.raw_created_time === "2026-12-13T09:15:00+05:30", "created time stored (local) and raw text kept");
check(a.status === "Unassigned" && !a.owner_id, "arrives Unassigned");
check(/^il_[0-9a-f]{24}$/.test(String(a.id)), "record id comes from the source id, not the row number");
// retry after someone worked on it
table.set("l:111", { ...a, owner_id: "rep-1", status: "Assigned", zip: "600002" });
const again = await post({ leads: sheet });
check(again.body.created === 0 && again.body.duplicates === 3 && again.body.skipped === 2, "retry creates nothing, all known rows are duplicates");
const kept = table.get("l:111")!;
check(kept.owner_id === "rep-1" && kept.status === "Assigned" && kept.zip === "600002", "retry keeps assignment, status and edits");
check((await post({ nope: 1 })).status === 400, "malformed body refused");
// the field names the live Apps Script uses
const live = await post({ leads: [
  { row: 2, source_lead_id: "l:900", full_name: "Live Script", phone_number: "p:555", post_code: "", validation_reasons: ["invalid_phone", "invalid_post_code"] },
] });
const lv = table.get("l:900");
check(live.body.created === 1 && !!lv, "source_lead_id is accepted as the source id");
check(lv?.reasons === "Invalid phone number; Missing postcode", `reason codes become readable text (got "${lv?.reasons}")`);

server.closeAllConnections();
await new Promise(done => server.close(() => done(null)));
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exitCode = failed ? 1 : 0;
