// Home, reports, forecasts, templates, automation, settings.
import fs from "node:fs";
import path from "node:path";
import { TMP, USERS, api, service, pickCombo, eventually, w, go, act, count, rows, doc, settings, member, text, closeModal, setField, clickPrimaryInModal, createViaForm } from "../lib.mjs";

export default [
  {
    id: "HOME-01", module: "Home", title: "Dashboard shows the numbers",
    steps: ["Open Home"], expected: "Greeting, KPI tiles, pipeline, tasks, meetings; Getting started list",
    async run(t) {
      await go(t.A, "home");
      const body = await text(t.A, "#content");
      t.check(/Good (morning|afternoon|evening), QA/.test(body), "greeting");
      t.check(body.includes("Open pipeline") && body.includes("Won this month"), "KPI tiles");
    },
  },
  {
    id: "REP-01", module: "Reports", title: "Built-in report opens",
    steps: ["Reports → Pipeline by Stage"], expected: "Chart/table of open deals by stage",
    async run(t) {
      await go(t.A, "reports");
      await act(t.A, { act: "pickReport", v: "b_pipeline" }); await w(700);
      t.check((await text(t.A, "#content")).includes("Pipeline by Stage"), "report shown");
    },
  },
  {
    id: "REP-02", module: "Reports", title: "Create and export a custom report",
    steps: ["Reports → Create Report → name → Save", "Export"], expected: "Report saved; export downloads a file",
    async run(t) {
      await go(t.A, "reports");
      const r0 = await count("reports");
      await act(t.A, { act: "newReport" }); await w(600);
      await setField(t.A, "#rpName", "QA report");
      await clickPrimaryInModal(t.A);
      t.check((await count("reports")) === r0 + 1, "report saved");
      await closeModal(t.A);
      const id = (await rows("reports")).pop()?.id;
      await act(t.A, { act: "pickReport", v: id }); await w(600);
      const d0 = t.A.downloads.length;
      await act(t.A, { act: "exportReport", v: id }); await w(2500);
      t.check(t.A.downloads.length > d0, "report exported");
    },
  },
  {
    id: "FC-01", module: "Forecasts", title: "Set monthly sales targets",
    steps: ["Forecasts → Set targets → enter amounts → Save"], expected: "Targets saved per person and month",
    async run(t) {
      await go(t.A, "forecasts");
      await act(t.A, { act: "setTargets" }); await w(600);
      await t.A.evaluate(() => { const i = document.querySelector("#modal input[data-tu]"); if (i) { i.value = "500000"; i.dispatchEvent(new Event("input", { bubbles: true })); } });
      await clickPrimaryInModal(t.A);
      t.check(JSON.stringify((await settings())?.targets ?? {}).includes("500000"), "target saved");
      await closeModal(t.A);
      t.check((await text(t.A, "#content")).includes("Forecasts"), "forecast screen shown");
    },
  },
  {
    id: "TPL-01", module: "Templates", title: "Create a message template",
    steps: ["Templates → New → name and text → Save"], expected: "Template saved and listed",
    async run(t) {
      await go(t.A, "templates");
      const t0 = await count("templates");
      await act(t.A, { act: "tplNew" }); await w(600);
      await t.A.evaluate(() => { for (const el of document.querySelectorAll("#modal input:not([type=checkbox]), #modal textarea")) if (!el.value) { el.value = "QA template"; el.dispatchEvent(new Event("input", { bubbles: true })); } });
      await clickPrimaryInModal(t.A);
      t.check((await count("templates")) === t0 + 1, "template saved");
      await closeModal(t.A);
    },
  },
  {
    id: "AUTO-01", module: "Automation", title: "Create and switch off a workflow rule",
    steps: ["Automation → New rule → name → Save", "Toggle it off"], expected: "Rule saved; switching it off is saved",
    async run(t) {
      await go(t.A, "automation");
      const w0 = await count("workflows");
      await act(t.A, { act: "newWf" }); await w(600);
      await setField(t.A, "#wfName", "QA rule");
      await clickPrimaryInModal(t.A);
      t.check(await eventually(async () => (await count("workflows")) === w0 + 1), "rule saved");
      await closeModal(t.A);
      const wf = (await rows("workflows")).pop();
      await go(t.A, "automation");
      await t.A.evaluate(id => document.querySelector(`[data-change="wfToggle"][data-id="${id}"]`)?.closest("label")?.click(), wf.id); await w(1500);
      t.check((await doc("workflows", wf.id))?.active === !wf.doc.active, "toggle saved");
    },
  },
  {
    id: "AUTO-02", module: "Automation", title: "Round-robin assignment gives new leads an owner",
    steps: ["Automation → Assignment → Leads → Round robin with QA Rep only → Save", "Create a lead with Auto-assign"], expected: "New lead owned by QA Rep",
    async run(t) {
      await go(t.A, "automation"); await act(t.A, { act: "autoTab", v: "assign" });
      await act(t.A, { act: "editAssign", m: "leads" }); await w(600);
      await setField(t.A, "#asMode", "roundrobin"); await w(300);
      await t.A.evaluate(name => document.querySelectorAll("#modal .asU").forEach(c => { c.checked = c.value === name; c.dispatchEvent(new Event("change", { bubbles: true })); }), USERS.rep.name);
      await clickPrimaryInModal(t.A); await closeModal(t.A);
      t.check((await settings())?.assign?.leads?.mode === "roundrobin", "assignment saved");
      await go(t.A, "leads");
      const id = await createViaForm(t.A, "leads", "QA Assigned");
      t.check(await eventually(async () => (await doc("leads", id))?.owner === USERS.rep.name), "lead auto-assigned to QA Rep");
      t.state.repLead = id;
    },
  },
  {
    id: "AUTO-03", module: "Automation", title: "Create a web form",
    steps: ["Automation → Web Forms → Create → Save"], expected: "Web form saved; embed code available",
    async run(t) {
      await go(t.A, "automation"); await act(t.A, { act: "autoTab", v: "forms" });
      const f0 = await count("webforms");
      await act(t.A, { act: "wfNewForm" }); await w(600);
      await clickPrimaryInModal(t.A); await closeModal(t.A);
      t.check((await count("webforms")) === f0 + 1, "web form saved");
    },
  },
  {
    id: "SET-01", module: "Settings", title: "Save company details",
    steps: ["Settings → Company → display name, GSTIN → Save settings"], expected: "Saved; shown on the home screen",
    async run(t) {
      await go(t.A, "settings"); await act(t.A, { act: "setTab", v: "company" });
      await setField(t.A, '[data-sk="company"]', "QA Company Ltd");
      await setField(t.A, '[data-sk="gstin"]', "29ABCDE1234F1Z5");
      await act(t.A, { act: "saveCompany" }); await w(1500);
      const s = await settings();
      t.check(s?.company === "QA Company Ltd" && s?.gstin === "29ABCDE1234F1Z5", "company details saved");
      await go(t.A, "home");
      t.check((await text(t.A, "#content")).includes("QA Company Ltd"), "shown on home");
    },
  },
  {
    id: "SET-02", module: "Settings", title: "Upload a company logo",
    steps: ["Settings → Company → Logo → upload a PNG"], expected: "Logo saved in settings",
    async run(t) {
      const png = path.join(TMP, "qa-logo.png");
      fs.writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
      await go(t.A, "settings"); await act(t.A, { act: "setTab", v: "company" });
      const input = await t.A.$('input[type=file][data-change="logoUpload"]');
      t.check(!!input, "logo upload control");
      if (input) { await input.uploadFile(png); await w(2000); }
      t.check(/^data:image\//.test((await settings())?.logo ?? ""), "logo saved");
    },
  },
  {
    id: "SET-03", module: "Settings", title: "Add a sales pipeline",
    steps: ["Settings → Pipelines → New Pipeline → Save"], expected: "Third pipeline saved",
    async run(t) {
      await go(t.A, "settings"); await act(t.A, { act: "setTab", v: "pipelines" });
      const n0 = ((await settings())?.pipelines ?? []).length;
      await act(t.A, { act: "editPipe" }); await w(600);
      await clickPrimaryInModal(t.A); await closeModal(t.A);
      t.check(((await settings())?.pipelines ?? []).length === n0 + 1, "pipeline added");
    },
  },
  {
    id: "SET-04", module: "Settings", title: "Add a custom field and see it in the form",
    steps: ["Settings → Custom fields → New → label → Save", "Open a new lead form"], expected: "Field saved and shown in the lead form",
    async run(t) {
      await go(t.A, "settings"); await act(t.A, { act: "setTab", v: "fields" });
      await act(t.A, { act: "cfNew" }); await w(600);
      await t.A.evaluate(() => { const i = document.querySelector("#modal input:not([type=checkbox])"); if (i) { i.value = "QA Field"; i.dispatchEvent(new Event("input", { bubbles: true })); } });
      await clickPrimaryInModal(t.A); await closeModal(t.A);
      t.check(JSON.stringify((await settings())?.customFields ?? {}).includes("QA Field"), "custom field saved");
      await act(t.A, { act: "create", m: "leads" }); await w(400);
      t.check(await t.A.$eval("#modal", m => m.textContent.includes("QA Field")), "field shown in lead form (under More details)");
      await closeModal(t.A);
    },
  },
  {
    id: "SET-05", module: "Settings", title: "Change a teammate's role",
    steps: ["Settings → Users & roles → set QA Rep to Manager, then back"], expected: "Role saved each time",
    async run(t) {
      await go(t.A, "settings"); await act(t.A, { act: "setTab", v: "users" }); await w(400);
      await t.A.select(`select[data-u="${USERS.rep.name}"]`, "Manager"); await w(2000);
      t.check((await member(USERS.rep.name))?.role === "Manager", "now Manager");
      await go(t.A, "settings"); await act(t.A, { act: "setTab", v: "users" }); await w(400);
      await t.A.select(`select[data-u="${USERS.rep.name}"]`, "Sales Rep"); await w(2000);
      t.check((await member(USERS.rep.name))?.role === "Sales Rep", "back to Sales Rep");
    },
  },
  {
    id: "SET-07", module: "Settings", title: "Edit a teammate's languages and states",
    steps: ["Settings → Users & roles → ✎ next to QA Rep", "Languages: add Hindi, remove English; States: type \"Kera\" → add Kerala → Save", "Send an unknown language to the API"],
    expected: "Saved on the person and shown in the team list; unknown language refused",
    async run(t) {
      await go(t.A, "settings"); await act(t.A, { act: "setTab", v: "users" }); await w(400);
      await act(t.A, { act: "editProfile", v: USERS.rep.name }); await w(400);
      await pickCombo(t.A, "pfLangs", ["Hindi", "English"]); // ticks Hindi, unticks English
      await pickCombo(t.A, "pfStates", ["Kera"]); // adds Kerala to Tamil Nadu
      await t.A.click("#pfSave"); await w(2500);
      const m = await member(USERS.rep.name);
      t.check(JSON.stringify(m?.languages) === '["Hindi","Tamil"]' && JSON.stringify(m?.states) === '["Kerala","Tamil Nadu"]', `saved (${m?.languages} · ${m?.states})`);
      t.check(JSON.stringify((await settings())?.profiles?.[USERS.rep.name]) === JSON.stringify({ states: ["Kerala", "Tamil Nadu"], languages: ["Hindi", "Tamil"] }), "in the settings for every page");
      await go(t.A, "settings"); await act(t.A, { act: "setTab", v: "users" }); await w(600);
      t.check((await text(t.A, "#content")).includes("Hindi, Tamil · Kerala, Tamil Nadu"), "shown in the team list");
      const bad = await api(t.clients.admin, "members/profile", { name: USERS.rep.name, languages: ["Klingon"] });
      t.check(bad.status === 400, "unknown language refused");
      t.check((await api(t.clients.mgr, "members/profile", { name: USERS.rep.name, languages: [] })).status === 403, "a Manager can't change it");
    },
  },
  {
    id: "AUTO-04", module: "Automation", title: "Auto-assign today's leads: covered states, then language",
    steps: ["QA Rep covers Tamil Nadu (speaks Tamil, Hindi); a second rep covers Kerala (Malayalam, English)", "9 new unassigned leads: Tamil Nadu ×3 (one written \"tamilnadu\"), Kerala ×2, Puducherry, Maharashtra, an unknown state, none",
      "Leads → Auto-assign", "Check the summary", "Assign"],
    expected: "Summary shows today's total, the state split and how each matched; nothing moves until Assign; then covered states go to their rep, Puducherry (Tamil) and Maharashtra (Hindi) by language to QA Rep, the rest shared; reps don't get the button",
    async run(t) {
      const rep2 = "QA Rep Two";
      t.check((await api(t.clients.admin, "members", { name: rep2, email: "hexigo.qa.rep2@example.com", role: "Sales Rep", languages: ["Malayalam", "English"], states: ["Kerala"] })).status === 200, "Kerala rep added");
      t.check((await api(t.clients.admin, "members/profile", { name: USERS.rep.name, languages: ["Tamil", "Hindi"], states: ["Tamil Nadu"] })).status === 204, "QA Rep covers Tamil Nadu");
      const d = new Date(), p2 = n => String(n).padStart(2, "0"), at = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T09:00:00`;
      const L = [["tn1", "Tamil Nadu"], ["tn2", "Tamil Nadu"], ["tn3", "tamilnadu"], ["kl1", "Kerala"], ["kl2", "KERALA"], ["py1", "Puducherry"], ["mh1", "Maharashtra"], ["xx1", "Lookup Failed"], ["xx2", ""]];
      for (const [k, st] of L) await service.rpc("crm_put", { p_col: "leads", p_id: "qa-aa-" + k, p_doc: { id: "qa-aa-" + k, fullName: "QA Auto " + k, state: st, leadStatus: "Not Contacted", createdAt: at, updatedAt: at } });
      await w(2500);
      await t.A.bringToFront(); await go(t.A, "leads");
      t.check(!!(await t.A.$('#content [data-act="autoAssign"]')), "Auto-assign button on Leads");
      await t.A.click('#content [data-act="autoAssign"]'); await w(800);
      const sum = await text(t.A, "#modal");
      t.check(/To assign\s*\d+/.test(sum) && sum.includes("New leads today"), "summary shows today's totals");
      t.check(sum.includes("Tamil Nadu") && sum.includes("Kerala") && sum.includes("Covers state") && sum.includes("Speaks Tamil") && sum.includes("Speaks Hindi") && sum.includes(rep2), "state split with how each matched and the reps");
      t.check(sum.includes("Not recognised") && sum.includes("Shared across all reps"), "unmatched leads listed separately");
      t.check(!(await doc("leads", "qa-aa-tn1"))?.owner, "nothing assigned before confirming");
      await t.A.click("#aaGo"); await w(4000);
      const own = {}; for (const [k] of L) own[k] = (await doc("leads", "qa-aa-" + k))?.owner;
      // other (real) Sales Reps on the project take part too, so check the rule rather than names
      const prof = (await settings())?.profiles ?? {}, roles = (await settings())?.roles ?? {};
      const covers = (u, st) => (prof[u]?.states ?? []).includes(st), speaks = (u, l) => (prof[u]?.languages ?? []).includes(l);
      t.check(["tn1", "tn2", "tn3"].every(k => covers(own[k], "Tamil Nadu")), `Tamil Nadu → a rep covering it (${["tn1", "tn2", "tn3"].map(k => own[k]).join(", ")})`);
      t.check(["kl1", "kl2"].every(k => covers(own[k], "Kerala")), `Kerala → a rep covering it (${own.kl1}, ${own.kl2})`);
      const pyCovered = Object.keys(prof).some(u => roles[u] === "Sales Rep" && covers(u, "Puducherry")), mhCovered = Object.keys(prof).some(u => roles[u] === "Sales Rep" && covers(u, "Maharashtra"));
      t.check(pyCovered ? covers(own.py1, "Puducherry") : speaks(own.py1, "Tamil"), `Puducherry → ${pyCovered ? "its rep" : "a Tamil speaker"} (${own.py1})`);
      t.check(mhCovered ? covers(own.mh1, "Maharashtra") : (speaks(own.mh1, "Marathi") || speaks(own.mh1, "Hindi")), `Maharashtra → ${mhCovered ? "its rep" : "a Marathi/Hindi speaker"} (${own.mh1})`);
      t.check([own.xx1, own.xx2].every(o => roles[o] === "Sales Rep"), `unmatched shared among Sales Reps (${own.xx1}, ${own.xx2})`);
      t.check(JSON.stringify((await doc("leads", "qa-aa-kl1"))?.timeline ?? []).includes(rep2), "the change is in the lead's history");
      await t.R.bringToFront(); await go(t.R, "leads");
      t.check(!(await t.R.$('#content [data-act="autoAssign"]')), "a Sales Rep doesn't get the button");
      await t.A.bringToFront();
    },
  },
  {
    id: "SET-06", module: "Settings", title: "Download a full backup",
    steps: ["Settings → Data → Backup"], expected: "A .json backup downloads",
    async run(t) {
      await go(t.A, "settings"); await act(t.A, { act: "setTab", v: "data" });
      const d0 = t.A.downloads.length;
      await act(t.A, { act: "backup" }); await w(2500);
      t.check(t.A.downloads.slice(d0).some(n => /\.json$/.test(n)), "backup downloaded");
    },
  },
];
