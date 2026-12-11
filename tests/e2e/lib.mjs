// Helpers for the end-to-end test suite (see run.mjs).
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { createClient } from "@supabase/supabase-js";

export const PORT = Number(process.env.TEST_PORT ?? 3011);
export const BASE = `http://localhost:${PORT}/`;
export const OUT = path.resolve("tests/e2e/results");
export const TMP = path.join(OUT, "tmp");
export const w = ms => new Promise(r => setTimeout(r, ms));

const URL_ = new URL(process.env.SUPABASE_URL).origin;
const PUB = process.env.SUPABASE_PUBLISHABLE_KEY, SEC = process.env.SUPABASE_SECRET_KEY;
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
export const supabaseUrl = URL_;
export const service = createClient(URL_, SEC, noSession); // test bookkeeping only
export const anon = () => createClient(URL_, PUB, noSession);

// Test people. Their emails are reserved for testing; cleanup removes exactly these.
export const USERS = {
  admin: { name: "QA Admin", email: "hexigo.qa.admin@example.com", password: "qa-Admin-pass-1", role: "Admin" },
  mgr: { name: "QA Manager", email: "hexigo.qa.manager@example.com", password: "qa-Mgr-pass-1", role: "Manager" },
  rep: { name: "QA Rep", email: "hexigo.qa.rep@example.com", password: "qa-Rep-pass-1", role: "Sales Rep" },
};
export const QA_EMAILS = Object.values(USERS).map(u => u.email).concat(["hexigo.qa.extra@example.com", "hexigo.qa.rep2@example.com"]);

export async function signedInClient(email, password) {
  const c = anon();
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`${email}: ${error.message}`);
  return c;
}
export async function api(client, pathName, body) {
  const t = client ? (await client.auth.getSession()).data.session?.access_token : undefined;
  const r = await fetch(BASE + "api/" + pathName, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...(t ? { Authorization: "Bearer " + t } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) };
}

// ------------------------------------------------------------ database helpers
// One table per collection (supabase/migrations/0005_relational_tables.sql), in load order.
export const TABLES = {
  products: "products", campaigns: "campaigns", webforms: "web_forms", accounts: "accounts", contacts: "contacts",
  leads: "leads", deals: "deals", quotes: "quotes", proformas: "proformas", invoices: "invoices", cases: "cases",
  tasks: "tasks", meetings: "meetings", calls: "calls", notes: "notes", attachments: "attachments",
  workflows: "workflows", reports: "reports", templates: "templates", config: "app_settings",
};
/** Every record of a collection as { id, doc }, read the way the app reads them (as `client`, so RLS applies). */
export async function readDocs(client, col, ids) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client.rpc("crm_docs", { p_col: col, p_ids: ids ?? null, p_from: from, p_limit: 1000 });
    if (error) return out;
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}
/** Saves a record the way the app does. Returns the Supabase error, if any. */
export async function put(client, col, id, d) {
  return (await client.rpc("crm_put", { p_col: col, p_id: id, p_doc: { ...d, id } })).error;
}
/** Deletes a record the way the app does (RLS: a record you may not delete is left alone, without an error). */
export async function del(client, col, id) {
  return (await client.rpc("crm_delete", { p_col: col, p_id: id })).error;
}

export async function count(col) {
  const { count: n } = await service.from(TABLES[col]).select("*", { count: "exact", head: true });
  return n ?? 0;
}
/** All records of a collection, oldest change first. */
export async function rows(col) {
  const docs = await readDocs(service, col);
  if (col === "config") return docs;
  const { data } = await service.from(TABLES[col]).select("id").order("db_updated_at");
  const pos = new Map((data ?? []).map((r, i) => [r.id, i]));
  return docs.sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
}
export async function doc(col, id) {
  return (await readDocs(service, col, [id]))[0]?.doc;
}
export const settings = () => doc("config", "settings");
export async function member(name) {
  const { data } = await service.from("members").select("*").eq("name", name).maybeSingle();
  return data;
}

/** Is this Supabase project in use by real people? (The suite then refuses to run.) */
export async function realPeople() {
  const { data } = await service.from("members").select("email");
  return (data ?? []).filter(m => !QA_EMAILS.includes(m.email)).map(m => m.email);
}

/** Removes everything the suite created: all records, files and the test people. */
export async function cleanup() {
  // children before parents; line items and payments go with their document
  await service.from("record_history").delete().neq("module", "");
  for (const t of Object.values(TABLES).reverse()) await service.from(t).delete().neq("id", "");
  const { data: objs } = await service.storage.from("attachments").list("", { limit: 1000 });
  if (objs?.length) await service.storage.from("attachments").remove(objs.map(o => o.name));
  await service.from("members").delete().in("email", QA_EMAILS);
  await service.from("setup_claims").delete().eq("id", 1);
  const { data: us } = await service.auth.admin.listUsers({ perPage: 200 });
  for (const u of us.users) if (QA_EMAILS.includes(u.email)) await service.auth.admin.deleteUser(u.id);
}

// ------------------------------------------------------------ browser
const BROWSERS = [
  process.env.BROWSER_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
].filter(Boolean);
export function launch() {
  const exe = BROWSERS.find(p => fs.existsSync(p));
  if (!exe) throw new Error("No Chrome or Edge found. Set BROWSER_PATH to your browser's executable.");
  const watch = !!process.env.HEADFUL;
  return puppeteer.launch({
    executablePath: exe,
    headless: !watch,
    // SLOWMO=ms pauses before every browser action so a person can follow along
    slowMo: Number(process.env.SLOWMO ?? (watch ? 60 : 0)),
    defaultViewport: null,
    args: watch ? ["--start-maximized"] : [],
  });
}

/** A fresh browser profile with the app open (signed out). Collects errors in page.issues. */
export async function newPage(browser, vp = { width: 1366, height: 900 }) {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport(vp);
  p.issues = [];
  p.on("pageerror", e => p.issues.push("page error: " + e.message));
  p.on("console", m => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/favicon|status of 40[0-9]/.test(t)) return; // expected refusals are checked by the tests themselves
    p.issues.push("console: " + t.slice(0, 300));
  });
  p.on("dialog", d => d.dismiss().catch(() => {}));
  const cdp = await p.createCDPSession();
  fs.mkdirSync(TMP, { recursive: true });
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: TMP, eventsEnabled: true }).catch(() => {});
  p.downloads = [];
  cdp.on("Browser.downloadWillBegin", e => p.downloads.push(e.suggestedFilename));
  // count anything the Content-Security-Policy blocks (it should block nothing the app needs)
  await p.evaluateOnNewDocument(() => document.addEventListener("securitypolicyviolation", e => {
    window.__cspViolations = (window.__cspViolations ?? 0) + 1;
    console.error(`CSP blocked ${e.blockedURI || "inline"} (${e.violatedDirective})`);
  }));
  await p.goto(BASE, { waitUntil: "load" });
  await p.bringToFront();
  await w(1500);
  return p;
}

export async function signIn(p, user) {
  await p.bringToFront();
  await typeInto(p, "#email", user.email);
  await typeInto(p, "#password", user.password);
  await p.click("button[type=submit]");
  await p.waitForSelector("#nav [data-go]", { timeout: 20000 });
  await w(2500);
  await p.evaluate(() => {
    const t = document.getElementById("toast");
    new MutationObserver(() => { if (!t.hidden && t.classList.contains("err")) (window.__errToasts ??= []).push(t.textContent); })
      .observe(t, { attributes: true, childList: true, characterData: true, subtree: true });
  });
}
export const errToasts = p => p.evaluate(() => { const a = window.__errToasts ?? []; window.__errToasts = []; return [...new Set(a)]; });
export const toastText = p => p.evaluate(() => document.getElementById("toast")?.textContent ?? "");

export async function typeInto(p, sel, v) {
  await p.click(sel, { count: 3 });
  await p.keyboard.press("Backspace");
  await p.type(sel, v);
}
export const text = (p, sel = "body") => p.$eval(sel, e => e.innerText).catch(() => "");

/** Runs a CRM action as if a button with these data attributes was clicked. */
export async function act(p, attrs) {
  await p.evaluate(a => {
    const b = document.createElement("button");
    for (const [k, v] of Object.entries(a)) b.setAttribute(k === "act" ? "data-act" : "data-" + k, v);
    b.style.display = "none";
    document.getElementById("content").appendChild(b);
    b.click();
    b.remove();
  }, attrs);
  await w(500);
}
/** A real (trusted) click on a CRM action, e.g. where the browser needs a user gesture. */
export async function realAct(p, attrs) {
  const h = await p.evaluateHandle(a => {
    const b = document.createElement("button");
    for (const [k, v] of Object.entries(a)) b.setAttribute(k === "act" ? "data-act" : "data-" + k, v);
    b.textContent = "test";
    b.style.cssText = "position:fixed;left:0;top:0;z-index:99999";
    document.body.appendChild(b);
    return b;
  }, attrs);
  await h.click();
  await h.evaluate(b => b.remove());
  await w(500);
}
/** Re-checks fn() for up to `ms` (saves reach the database a moment after the click). */
export async function eventually(fn, ms = 6000) {
  for (const end = Date.now() + ms; ; await w(300)) { const v = await fn(); if (v || Date.now() > end) return v; }
}
/** Picks values in a searchable picker (state, languages) the way a person does: open, type, Enter. */
export async function pickCombo(p, id, values) {
  await p.click(`.combo:has(#${id}) .comboBtn`); await w(250);
  for (const v of values) { await p.type(".comboPop .comboQ", v); await p.keyboard.press("Enter"); await w(150); await p.evaluate(() => { const q = document.querySelector(".comboPop .comboQ"); if (q) { q.value = ""; q.dispatchEvent(new Event("input")); } }); }
  if (await p.$(".comboPop")) await p.keyboard.press("Escape");
  await w(200);
}
export const comboValue = (p, id) => p.$eval("#" + id, e => e.value).catch(() => null);
/** Opens the account menu (top bar → your name) and picks "pw" (Change password) or "out" (Sign out). */
export async function accountAction(p, which) {
  await p.evaluate(() => document.querySelector(".whoBtn")?.click()); await w(300);
  await p.evaluate(a => document.querySelector(`#menu [data-a="${a}"]`)?.click(), which); await w(600);
}
export async function go(p, view) {
  await p.evaluate(v => document.querySelector(`#nav [data-go="${v}"]`)?.click(), view);
  await w(700);
}
export async function openRecord(p, m, id) {
  await p.evaluate((m, id) => { const a = document.createElement("a"); a.dataset.open = `${m}:${id}`; document.getElementById("content").appendChild(a); a.click(); a.remove(); }, m, id);
  await w(900);
}
export const modalOpen = p => p.$eval("#modal", m => !m.hidden).catch(() => false);
export async function closeModal(p) {
  await p.evaluate(() => document.querySelector("#modal [data-act=closeModal]")?.click());
  await w(250);
  await p.evaluate(() => { const m = document.getElementById("modal"); if (m && !m.hidden) { m.hidden = true; m.innerHTML = ""; } });
}
export async function clickPrimaryInModal(p) {
  await p.evaluate(() => [...document.querySelectorAll("#modal .mf .btn.pri")].pop()?.click());
  await w(1500);
}
export async function setField(p, sel, value) {
  await p.evaluate((sel, value) => {
    const el = document.querySelector(sel); if (!el) return;
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, sel, value);
}
export async function pickFirst(p, sel) {
  return p.evaluate(sel => {
    const s = document.querySelector(sel); const o = s && [...s.options].find(o => o.value);
    if (!o) return null;
    s.value = o.value; s.dispatchEvent(new Event("change", { bubbles: true }));
    return o.value;
  }, sel);
}

/** Fills empty required fields (and the usual name fields) of the open record form. */
export async function fillForm(p, tag) {
  return p.evaluate(tag => {
    const filled = [];
    const today = new Date().toISOString().slice(0, 10);
    for (const fi of document.querySelectorAll("#modal .fi")) {
      const req = !!fi.querySelector(".req");
      const key = fi.dataset.fi || "";
      if (!req && !/^(fullName|lastName|firstName|name|subject|title|company|email|amount|unitPrice|phone)$/.test(key)) continue;
      const el = fi.querySelector("input:not([type=checkbox]):not([type=hidden]), select, textarea");
      if (!el || el.readOnly || el.disabled) continue;
      if (el.tagName === "SELECT") {
        if (!el.value) { const o = [...el.options].find(o => o.value); if (o) { el.value = o.value; el.dispatchEvent(new Event("change", { bubbles: true })); filled.push(key); } }
        continue;
      }
      if (el.value) continue;
      const t = el.type;
      el.value = t === "email" ? `${tag.toLowerCase().replace(/[^a-z0-9]/g, "")}@example.com` : t === "number" ? "1000" : t === "date" ? today
        : t === "datetime-local" ? today + "T10:00" : t === "time" ? "10:00" : t === "tel" ? "9876543210" : `${tag} ${key}`;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      filled.push(key);
    }
    return filled;
  }, tag);
}

/** Opens the create form for module m, fills it, saves; returns the new record's id (or null). */
export async function createViaForm(p, m, tag, extra) {
  const before = new Set((await rows(m)).map(r => r.id));
  await act(p, { act: "create", m });
  if (!(await p.$("#modal #saveRec"))) return null;
  await fillForm(p, tag);
  if (extra) await extra(p);
  await p.click("#modal #saveRec"); await w(900);
  if (await p.$("#dupWarn")) { await p.click("#modal #saveRec"); await w(900); }
  await w(800);
  if (await p.$("#modal #saveRec")) await closeModal(p);
  return (await rows(m)).map(r => r.id).find(id => !before.has(id)) ?? null;
}
