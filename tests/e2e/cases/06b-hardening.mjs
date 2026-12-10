// Security audit regression tests (fixes of 2026-12-09): files, shared data, stored XSS,
// security headers, document numbers, rate limits.
import { USERS, BASE, api, service, w, go, act, realAct, openRecord, rows, doc, settings, text, closeModal } from "../lib.mjs";

const BUCKET = "attachments";
const XSS = `<img src=x onerror="window.__xss=1">`;

export default [
  {
    id: "SEC-10", module: "Security", title: "A Sales Rep can't open or delete other people's files",
    steps: ["As QA Rep: list files, open and delete the Admin's attachment", "Upload, open and delete an own file", "Upload an SVG"],
    expected: "Admin's file invisible, can't be opened or deleted; own file works; SVG refused",
    async run(t) {
      const { data: all } = await service.storage.from(BUCKET).list("", { limit: 100 });
      const adminFile = all?.[0]?.name;
      t.check(!!adminFile, "the Admin's uploaded file exists");
      const store = t.clients.rep.storage.from(BUCKET);
      const listed = (await store.list("", { limit: 100 })).data ?? [];
      t.check(!listed.some(o => o.name === adminFile), "not in the rep's file list");
      t.check(!!(await store.createSignedUrl(adminFile, 60)).error, "rep can't get a link to it");
      await store.remove([adminFile]);
      t.check(((await service.storage.from(BUCKET).list("", { limit: 100 })).data ?? []).some(o => o.name === adminFile), "rep can't delete it");
      const own = "qarepown" + Date.now();
      t.check(!(await store.upload(own, new Blob(["hello"], { type: "text/plain" }), { contentType: "text/plain" })).error, "rep uploads own file");
      t.check(!(await store.createSignedUrl(own, 60)).error, "rep opens own file");
      await store.remove([own]);
      t.check(!((await service.storage.from(BUCKET).list("", { limit: 100 })).data ?? []).some(o => o.name === own), "rep deletes own file");
      const svg = await store.upload("qasvg" + Date.now(), new Blob(["<svg xmlns='http://www.w3.org/2000/svg'/>"], { type: "image/svg+xml" }), { contentType: "image/svg+xml" });
      t.check(!!svg.error, "SVG upload refused");
    },
  },
  {
    id: "SEC-11", module: "Security", title: "Sales Reps can't change shared data",
    steps: ["As QA Rep: change a product price, delete a campaign, edit the Admin's report, write to an unknown collection or another config document",
      "Open Products as QA Rep"],
    expected: "All refused; no Create button on Products; rep can still save an own report",
    async run(t) {
      const rep = t.clients.rep.from("records");
      const prod = (await rows("products"))[0];
      await rep.update({ doc: { ...prod.doc, unitPrice: 1 } }).eq("col", "products").eq("id", prod.id);
      t.check((await doc("products", prod.id))?.unitPrice === prod.doc.unitPrice, "product price unchanged");
      const camp = (await rows("campaigns"))[0];
      await rep.delete().eq("col", "campaigns").eq("id", camp.id);
      t.check(!!(await doc("campaigns", camp.id)), "campaign not deleted");
      const rpt = (await rows("reports"))[0];
      await rep.update({ doc: { ...rpt.doc, name: "Hijacked" } }).eq("col", "reports").eq("id", rpt.id);
      t.check((await doc("reports", rpt.id))?.name === rpt.doc.name, "Admin's report unchanged");
      t.check(!!(await rep.insert({ col: "zzz", id: "x1", doc: { owner: USERS.rep.name } })).error, "unknown collection refused");
      t.check(!!(await rep.insert({ col: "config", id: "other", doc: {} })).error, "other config documents refused");
      t.check(!(await rep.insert({ col: "reports", id: "qa-rep-report", doc: { id: "qa-rep-report", name: "Mine", owner: USERS.rep.name } })).error, "own report saved");
      await t.R.bringToFront(); await go(t.R, "products");
      t.check(!(await t.R.$('#content [data-act="create"][data-m="products"]')), "no Create button for the rep");
    },
  },
  {
    id: "SEC-12", module: "Security", title: "Notes only on records you can see",
    steps: ["As QA Rep: add a note to the Admin's lead, then to an own lead"], expected: "First refused, second saved",
    async run(t) {
      const adminLead = (await rows("leads")).find(r => r.doc.owner === USERS.admin.name);
      const rep = t.clients.rep.from("records");
      t.check(!!(await rep.insert({ col: "notes", id: "qa-n1", doc: { id: "qa-n1", module: "leads", recordId: adminLead.id, text: "x", owner: USERS.rep.name } })).error, "note on someone else's lead refused");
      t.check(!(await rep.insert({ col: "notes", id: "qa-n2", doc: { id: "qa-n2", module: "leads", recordId: t.state.repLead, text: "ok", owner: USERS.rep.name } })).error, "note on own lead saved");
    },
  },
  {
    id: "SEC-13", module: "Security", title: "Script hidden in data stays harmless text",
    steps: ["Manager saves a workflow trigger and a stage % containing HTML", "Rep saves an attachment whose link is a javascript: URL",
      "Admin opens Automation, Settings → Pipelines, and clicks the attachment"],
    expected: "Shown as text; no element or script injected; the link doesn't run",
    async run(t) {
      const mgr = t.clients.mgr.from("records");
      t.check(!(await mgr.insert({ col: "workflows", id: "qa-xss-wf", doc: { id: "qa-xss-wf", name: "XSS rule", module: "leads", trigger: XSS, active: false, actions: [], conds: [] } })).error, "manager saved the workflow");
      const s = await settings();
      await mgr.update({ doc: { ...s, pipelines: [...s.pipelines, { id: "qa-xss", name: "XSS pipe", stages: [{ name: "New", prob: XSS }, { name: "Closed Won", prob: 100 }, { name: "Closed Lost", prob: 0 }] }] } }).eq("col", "config").eq("id", "settings");
      t.check(((await settings())?.pipelines ?? []).some(p => p.id === "qa-xss"), "manager saved the pipeline");
      t.check(!(await t.clients.rep.from("records").insert({ col: "attachments", id: "qa-xss-att", doc: { id: "qa-xss-att", module: "leads", recordId: t.state.repLead, name: "Signed_PO.pdf", type: "application/pdf", size: 1, owner: USERS.rep.name, url: "javascript:window.__xss=1" } })).error, "rep saved the attachment");
      const A = t.A; await A.bringToFront(); await w(1500);
      const injected = () => A.evaluate(() => ({ ran: !!window.__xss, el: !!document.querySelector('#content img[src="x"], #modal img[src="x"]') }));
      await go(A, "automation");
      t.check((await text(A, "#content")).includes("<img src=x"), "workflow trigger shown as text");
      t.check(!(await injected()).el, "no element injected on Automation");
      await go(A, "settings"); await act(A, { act: "setTab", v: "pipelines" });
      t.check(!(await injected()).el, "no element injected on Pipelines");
      await openRecord(A, "leads", t.state.repLead);
      await realAct(A, { act: "openAtt", id: "qa-xss-att" }); await w(1500);
      for (const p of await A.browser().pages()) if (p !== A && p !== t.R && p !== t.M && /^about:blank|^javascript/.test(p.url())) await p.close().catch(() => {});
      t.check(!(await injected()).ran, "javascript: link didn't run");
      t.check(A.url().startsWith(BASE), "Admin still on the CRM");
      await closeModal(A);
      // tidy up
      await service.from("records").delete().in("id", ["qa-xss-wf", "qa-xss-att"]);
      const s2 = await settings();
      await t.clients.admin.from("records").update({ doc: { ...s2, pipelines: s2.pipelines.filter(p => p.id !== "qa-xss") } }).eq("col", "config").eq("id", "settings");
    },
  },
  {
    id: "SEC-14", module: "Security", title: "Security headers and safe error messages",
    steps: ["Load the page and the API", "Send a malformed request"], expected: "CSP, framing, nosniff and referrer headers present; error has no internal details",
    async run(t) {
      for (const url of [BASE, BASE + "api/config"]) {
        const h = (await fetch(url)).headers;
        t.check(/script-src 'self'/.test(h.get("content-security-policy") ?? "") && /frame-ancestors 'none'/.test(h.get("content-security-policy") ?? ""), `CSP on ${url.replace(BASE, "/")}`);
        t.check(h.get("x-frame-options") === "DENY" && h.get("x-content-type-options") === "nosniff" && !!h.get("referrer-policy"), `framing/nosniff/referrer on ${url.replace(BASE, "/")}`);
        t.check(!h.get("x-powered-by"), "no X-Powered-By");
      }
      const r = await fetch(BASE + "api/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{bad json" });
      const body = await r.text();
      t.check(r.status === 400 && !/node_modules|SyntaxError|stack|\.js:\d+/i.test(body), `malformed request: ${r.status}, no internals`);
      t.check((await t.A.evaluate(() => window.__cspViolations ?? 0)) === 0, "no CSP violations in the app");
    },
  },
  {
    id: "SEC-15", module: "Security", title: "Document numbers stay unique; negative amounts refused",
    steps: ["As QA Rep, save an invoice that copies the Admin's invoice number", "Save an invoice with a negative quantity"],
    expected: "Rep's invoice gets the next free number; negative quantity refused",
    async run(t) {
      const taken = (await rows("invoices")).map(r => r.doc.number).filter(Boolean);
      const rep = t.clients.rep.from("records");
      const d = { id: "qa-inv-dup", subject: "Dup", owner: USERS.rep.name, number: taken[0], items: [{ qty: 1, price: 10 }] };
      t.check(!(await rep.insert({ col: "invoices", id: d.id, doc: d })).error, "rep's invoice saved");
      const got = (await doc("invoices", d.id))?.number;
      t.check(!!got && !taken.includes(got), `renumbered ${taken[0]} → ${got}`);
      const neg = await rep.insert({ col: "invoices", id: "qa-inv-neg", doc: { ...d, id: "qa-inv-neg", number: "", items: [{ qty: -5, price: 10 }] } });
      t.check(!!neg.error, "negative quantity refused");
    },
  },
  {
    id: "SEC-16", module: "Security", title: "Password changes are rate limited",
    steps: ["Call change-password 12 times in a minute"], expected: "Later attempts get \"Too many attempts\" (429)",
    async run(t) {
      let last = 0;
      for (let i = 0; i < 12; i++) last = (await api(t.clients.mgr, "me/password", { current: "x", next: "short" })).status;
      t.check(last === 429, `blocked after repeated attempts (${last})`);
    },
  },
];
