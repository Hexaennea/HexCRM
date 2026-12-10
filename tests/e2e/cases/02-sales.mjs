// Leads, contacts, accounts, deals, products, campaigns, cases.
import fs from "node:fs";
import path from "node:path";
import { TMP, w, go, act, realAct, openRecord, createViaForm, count, rows, doc, text, closeModal, modalOpen, setField, pickFirst, clickPrimaryInModal, service, typeInto } from "../lib.mjs";

const createCase = (id, module, m, tag) => ({
  id, module, title: `Create a ${module.toLowerCase().replace(/s$/, "")} through the form`,
  steps: [`${module} → Create`, "Fill the required fields", "Save"], expected: "Saved to the database and shown in the list",
  async run(t) {
    await go(t.A, m);
    const rid = await createViaForm(t.A, m, tag);
    t.check(!!rid, "record saved");
    t.state[m] = rid;
    await go(t.A, m);
    t.check((await text(t.A, "#content")).includes(tag), "shown in the list");
  },
});
const detailCase = (id, module, m) => ({
  id, module, title: `${module} detail page`,
  steps: ["Open the record"], expected: "Detail page with overview, timeline and related lists",
  async run(t) {
    await openRecord(t.A, m, t.state[m]);
    t.check(!!(await t.A.$("#content [data-act=dtab]")) || (await text(t.A, "#content")).includes("Timeline"), "detail page shown");
  },
});

export default [
  createCase("ACC-01", "Accounts", "accounts", "QA Account"),
  detailCase("ACC-02", "Accounts", "accounts"),
  {
    id: "ACC-03", module: "Accounts", title: "Upload and open an attachment",
    steps: ["Account → Attachments → upload a file", "Click the file"], expected: "File stored privately; opens in a new tab through a signed link",
    async run(t) {
      fs.mkdirSync(TMP, { recursive: true });
      const f = path.join(TMP, "qa-attachment.txt"); fs.writeFileSync(f, "QA attachment");
      await openRecord(t.A, "accounts", t.state.accounts);
      const before = await count("attachments");
      const input = await t.A.$("#content input[type=file]");
      t.check(!!input, "upload control present");
      if (input) { await input.uploadFile(f); await w(4000); }
      t.check((await count("attachments")) === before + 1, "attachment record saved");
      const files = (await service.storage.from("attachments").list()).data ?? [];
      t.check(files.length > 0, "file in private storage");
      const link = await t.A.$('#content [data-act="openAtt"]');
      const n0 = (await t.A.browserContext().pages()).length;
      if (link) { await link.click(); await w(4000); }
      const pages = await t.A.browserContext().pages();
      t.check(pages.length > n0 && /\/storage\/v1\/object\/sign\//.test(pages[pages.length - 1].url()), "opens via signed link in a new tab");
      for (const pg of pages.slice(n0)) await pg.close();
      await t.A.bringToFront();
    },
  },
  createCase("CON-01", "Contacts", "contacts", "QA Contact"),
  detailCase("CON-02", "Contacts", "contacts"),
  {
    id: "CON-03", module: "Contacts", title: "Edit a field in place on the detail page",
    steps: ["Contact detail → click a field value", "Type a new value", "Enter"], expected: "Value saved; timeline records the change",
    async run(t) {
      await openRecord(t.A, "contacts", t.state.contacts);
      const target = await t.A.$('#content [data-ie="title"], #content [data-ie="department"], #content [data-ie="phone"]');
      t.check(!!target, "editable field present");
      if (!target) return;
      const key = await target.evaluate(e => e.dataset.ie);
      await target.click(); await w(300);
      await t.A.keyboard.down("Control"); await t.A.keyboard.press("a"); await t.A.keyboard.up("Control");
      await t.A.keyboard.type(key === "phone" ? "9123456780" : "Head of QA"); await t.A.keyboard.press("Enter"); await w(1500);
      const d = await doc("contacts", t.state.contacts);
      t.check(d?.[key] === (key === "phone" ? "9123456780" : "Head of QA"), `${key} saved`);
      t.check(JSON.stringify(d?.timeline ?? []).includes("changed"), "timeline entry added");
    },
  },
  createCase("LEAD-01", "Leads", "leads", "QA Lead"),
  {
    id: "LEAD-02", module: "Leads", title: "Required fields are enforced",
    steps: ["Leads → Create", "Save without filling anything"], expected: "Errors next to required fields; nothing saved",
    async run(t) {
      const before = await count("leads");
      await act(t.A, { act: "create", m: "leads" }); await w(300);
      await t.A.click("#modal #saveRec"); await w(600);
      const errs = await t.A.$$eval("#modal .fi.err", e => e.length);
      t.check(errs > 0, "errors shown");
      t.check((await count("leads")) === before, "nothing saved");
      await closeModal(t.A);
    },
  },
  {
    id: "LEAD-03", module: "Leads", title: "Duplicate warning",
    steps: ["Create a lead with the same email as an existing one"], expected: "\"This may already exist\" warning before saving",
    async run(t) {
      const existing = await doc("leads", t.state.leads);
      await act(t.A, { act: "create", m: "leads" }); await w(300);
      await setField(t.A, "#f_fullName", "Dup Lead"); await setField(t.A, "#f_email", existing.email);
      await t.A.click("#modal #saveRec"); await w(800);
      t.check(!!(await t.A.$("#dupWarn")), "duplicate warning shown");
      await closeModal(t.A);
    },
  },
  detailCase("LEAD-04", "Leads", "leads"),
  {
    id: "LEAD-05", module: "Leads", title: "Add a note",
    steps: ["Lead detail → write a note → Add"], expected: "Note saved and listed",
    async run(t) {
      await openRecord(t.A, "leads", t.state.leads);
      const before = await count("notes");
      const box = await t.A.$("#content textarea");
      if (box) { await box.type("QA note"); await t.A.evaluate(() => document.querySelector("#content [data-act=addNote]")?.click()); await w(1500); }
      t.check((await count("notes")) === before + 1, "note saved");
      t.check((await text(t.A, "#content")).includes("QA note"), "note shown");
    },
  },
  {
    id: "LEAD-06", module: "Leads", title: "Import leads from a CSV file",
    steps: ["Leads → Import", "Choose a CSV with 2 rows (Ad Name, Full Name, Phone, Email, City, PIN)", "Import"], expected: "Preview shows 2 new leads; both saved with the uploaded values",
    async run(t) {
      const f = path.join(TMP, "qa-import.csv");
      fs.writeFileSync(f, "created_time,Ad Name,Full Name,Phone,Email,City,PIN / Zip code\n2026-06-05 14:30,QA Ad,Imp Orted,+919811100001,imp.orted@example.com,Chennai,600001\n2026-06-06 09:15,QA Ad,Sec Ond,+919811100002,sec.ond@example.com,Salem,636001\n");
      await go(t.A, "leads");
      const before = await count("leads");
      await act(t.A, { act: "importCsv", m: "leads" }); await w(600);
      const input = await t.A.$("#bkFile");
      t.check(!!input, "import dialog opens");
      if (input) { await input.uploadFile(f); await w(2500); }
      t.check((await text(t.A, "#modal")).includes("2 rows"), "preview of 2 rows");
      await clickPrimaryInModal(t.A); await w(2500);
      t.check((await count("leads")) === before + 2, "2 leads added");
      const imp = (await rows("leads")).find(r => r.doc.fullName === "Imp Orted")?.doc;
      t.check(imp?.adName === "QA Ad" && imp?.phone === "+919811100001" && imp?.city === "Chennai" && imp?.zip === "600001" && imp?.leadCreatedAt === "2026-06-05T14:30", "uploaded values kept as-is");
      await closeModal(t.A);
    },
  },
  {
    id: "LEAD-07", module: "Leads", title: "Export leads to Excel",
    steps: ["Leads → Export"], expected: "An .xlsx file downloads",
    async run(t) {
      await go(t.A, "leads");
      const d0 = t.A.downloads.length;
      await act(t.A, { act: "exportCsv", m: "leads" }); await w(2500);
      t.check(t.A.downloads.slice(d0).some(n => /\.xlsx$/.test(n)), "xlsx downloaded");
    },
  },
  {
    id: "LEAD-08", module: "Leads", title: "Search finds a lead",
    steps: ["Type part of a lead name in the top search"], expected: "Matching lead listed in results",
    async run(t) {
      await t.A.click("#gsearch"); await t.A.type("#gsearch", "Orted"); await w(1000);
      t.check((await text(t.A, "#sres")).includes("Orted"), "lead found");
      await t.A.evaluate(() => { const g = document.getElementById("gsearch"); g.value = ""; g.blur(); document.getElementById("sres").hidden = true; });
    },
  },
  {
    id: "LEAD-09", module: "Leads", title: "Convert a lead",
    steps: ["Lead → Convert", "Keep 'create deal' ticked", "Convert"], expected: "Contact, account and deal created; lead removed; notes move to the contact",
    async run(t) {
      const id = (await rows("leads")).find(r => r.doc.fullName === "Imp Orted")?.id;
      const [c0, a0, d0] = [await count("contacts"), await count("accounts"), await count("deals")];
      await act(t.A, { act: "convertLead", id }); await w(600);
      await clickPrimaryInModal(t.A); await w(1500);
      t.check((await count("contacts")) === c0 + 1, "contact created");
      t.check((await count("accounts")) === a0 + 1, "account created");
      t.check((await count("deals")) === d0 + 1, "deal created");
      t.check(!(await doc("leads", id)), "lead removed");
    },
  },
  {
    id: "LEAD-10", module: "Leads", title: "Select and delete a lead",
    steps: ["Leads list → tick a row → Delete → confirm"], expected: "Lead deleted",
    async run(t) {
      await go(t.A, "leads"); await w(500);
      const n0 = await count("leads");
      const boxes = await t.A.$$("#content [data-change=selRow], #content input[type=checkbox][data-id]");
      if (boxes.length) { await boxes[boxes.length - 1].click(); await w(300); }
      await t.A.evaluate(() => document.querySelector("#content [data-act=massDelete]")?.click()); await w(500);
      if (await t.A.$("#cfYes")) { await t.A.click("#cfYes"); await w(2000); }
      t.check((await count("leads")) === n0 - 1, "one lead deleted");
    },
  },
  createCase("DEAL-01", "Deals", "deals", "QA Deal"),
  detailCase("DEAL-02", "Deals", "deals"),
  {
    id: "DEAL-03", module: "Deals", title: "Move a deal along the stage bar",
    steps: ["Deal detail → click a later stage"], expected: "Stage and probability updated",
    async run(t) {
      const before = (await doc("deals", t.state.deals)).stage;
      await openRecord(t.A, "deals", t.state.deals);
      const btns = await t.A.$$("#content [data-act=setStage]");
      if (btns.length > 2) { await btns[2].click(); await w(1500); }
      await closeModal(t.A);
      const d = await doc("deals", t.state.deals);
      t.check(d.stage !== before, `stage changed (${before} → ${d.stage})`);
    },
  },
  {
    id: "DEAL-04", module: "Deals", title: "Kanban board",
    steps: ["Deals → Kanban view"], expected: "A column per stage with deal cards",
    async run(t) {
      await go(t.A, "deals"); await act(t.A, { act: "dealMode", v: "kanban" }); await w(600);
      t.check((await t.A.$$(".kcol, .kanban .col, [data-stage]")).length >= 3, "stage columns shown");
      await act(t.A, { act: "dealMode", v: "list" });
    },
  },
  {
    id: "DEAL-05", module: "Deals", title: "Close a deal as won",
    steps: ["Deal → Close deal → Closed Won → reason"], expected: "Stage Closed Won; reason saved as a note",
    async run(t) {
      const n0 = await count("notes");
      await act(t.A, { act: "dealOutcome", id: t.state.deals }); await w(500);
      await setField(t.A, "#doWhy", "QA won reason");
      await t.A.click("#doGo"); await w(1500);
      t.check((await doc("deals", t.state.deals)).stage === "Closed Won", "deal won");
      t.check((await count("notes")) === n0 + 1, "reason saved as note");
    },
  },
  createCase("PROD-01", "Products", "products", "QA Product"),
  detailCase("PROD-02", "Products", "products"),
  createCase("CAMP-01", "Campaigns", "campaigns", "QA Campaign"),
  detailCase("CAMP-02", "Campaigns", "campaigns"),
  createCase("CASE-01", "Cases", "cases", "QA Case"),
  detailCase("CASE-02", "Cases", "cases"),
];
