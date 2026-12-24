// @ts-nocheck
/* =====================================================================
   HEX CRM engine — ported unchanged from the original single-file app.
   It renders into the DOM skeleton that <CrmShell/> (React) provides:
   #nav, #content, #banner, #gsearch, #sres, #meSel, #modal, #toast.
   Data goes through window.claude.use("db" | "assets" | "downloads" | "user"),
   which src/platform/host.ts implements against the Express API.
   Type-checking is off here: the code is kept byte-for-byte so the UI and
   behaviour stay identical. New code lives in typed modules alongside it.
   ===================================================================== */
import INITIAL_DATA from "@shared/initial-data.json";
import DEFAULT_TEMPLATES_DATA from "@shared/default-templates.json";
import { mountLeadActivity } from "../dashboard/LeadActivity";
import { renderInvoiceHtml, ensureInvoiceStyles, fitInvoicePreview, invoicePdfBytes, invMoney, placeOfSupply, splitTerms } from "../invoice/invoiceTemplate";
const SAMPLE = INITIAL_DATA;
"use strict";
/* =====================================================================
   HEX CRM — core: helpers, icons, module schema, data store
   ===================================================================== */

// ---------- tiny helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = p => p + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 7);
const pad = n => String(n).padStart(2, "0");
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const nowStr = () => { const d = new Date(); return `${todayStr()}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const addDays = (s, n) => { const d = new Date(s + "T00:00:00"); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const dayDiff = (a, b) => Math.round((new Date(a + "T00:00:00") - new Date(b + "T00:00:00")) / 864e5);
const clone = o => JSON.parse(JSON.stringify(o));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtDate(s) {
  if (!s) return "";
  const [y, m, d] = String(s).slice(0, 10).split("-");
  if (!d) return s;
  return `${+d} ${MONTHS[+m - 1]} ${y}`;
}
function fmtDT(s) {
  if (!s) return "";
  const t = String(s).slice(11, 16);
  if (!t) return fmtDate(s);
  let [h, mi] = t.split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12;
  return `${fmtDate(s)}, ${h}:${pad(mi)} ${ap}`;
}
function fmtAgo(s) {
  if (!s) return "";
  const diff = (Date.now() - new Date(s).getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return Math.floor(diff / 60) + " min ago";
  if (diff < 86400) return Math.floor(diff / 3600) + " hr ago";
  if (diff < 86400 * 7) return Math.floor(diff / 86400) + " days ago";
  return fmtDate(s);
}
const CUR_LOCALE = { INR: "en-IN", USD: "en-US", EUR: "de-DE", GBP: "en-GB", AED: "en-AE", SGD: "en-SG", AUD: "en-AU" };
function money(n, compact) {
  const cur = S.settings.currency || "INR";
  n = Number(n) || 0;
  if (compact) {
    const sym = new Intl.NumberFormat(CUR_LOCALE[cur] || "en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).formatToParts(0).find(p => p.type === "currency")?.value || "";
    const a = Math.abs(n);
    if (cur === "INR") {
      if (a >= 1e7) return sym + (n / 1e7).toFixed(a >= 1e8 ? 0 : 2).replace(/\.?0+$/, "") + " Cr";
      if (a >= 1e5) return sym + (n / 1e5).toFixed(1).replace(/\.0$/, "") + " L";
      if (a >= 1e3) return sym + (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
      return sym + Math.round(n);
    }
    if (a >= 1e9) return sym + (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
    if (a >= 1e6) return sym + (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    if (a >= 1e3) return sym + (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
    return sym + Math.round(n);
  }
  return new Intl.NumberFormat(CUR_LOCALE[cur] || "en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(n);
}
const num = n => new Intl.NumberFormat(CUR_LOCALE[S.settings.currency] || "en-IN").format(Number(n) || 0);

const AV_COLORS = ["#86176f", "#1f9d61", "#c77700", "#7b4dd6", "#d23f3f", "#0f8b8d", "#b2457f", "#4a5ea8"];
function initials(name) { const p = String(name || "?").replace(/^(Dr|Mr|Ms|Mrs)\.?\s+/i, "").trim().split(/\s+/); return ((p[0] || "?")[0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase(); }
function avColor(name) { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AV_COLORS[h % AV_COLORS.length]; }
const avatar = (name, cls = "") => `<span class="av ${cls}" style="background:${avColor(name)}">${esc(initials(name))}</span>`;
const ownerChip = n => n ? `<span class="own">${avatar(n)}${esc(n)}</span>` : `<span class="muted">—</span>`;

// ---------- icons (simple stroke icons)
const IP = {
  home: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  leads: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21v-1a6 6 0 0 1 6-6h4M18 15v6M15 18h6",
  contacts: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  accounts: "M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1",
  deals: "M20 12V8H6a2 2 0 0 1 0-4h12v4M4 6v12a2 2 0 0 0 2 2h14v-4M18 12a2 2 0 0 0 0 4h4v-4z",
  activities: "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9",
  tasks: "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9",
  meetings: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  calls: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z",
  products: "M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7zM3.3 7L12 12l8.7-5M12 22V12",
  proformas: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 15h6M12 12v6",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
  phonePlus: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.9 2z",
  calc: "M4 2h16v20H4zM8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h.01M12 19h4",
  quotes: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5",
  invoices: "M4 2v20l3-2 3 2 3-2 3 2 3-2 1 .7V2l-1 .7L16 1l-3 2-3-2-3 2zM8 8h8M8 12h8M8 16h5",
  campaigns: "M3 11l18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6",
  cases: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v.01M12 8v4",
  reports: "M3 3v18h18M7 16v-4M12 16V8M17 16v-7",
  automation: "M13 2L3 14h9l-1 8 10-12h-9z",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
  plus: "M12 5v14M5 12h14",
  x: "M18 6L6 18M6 6l12 12",
  lock: "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  chevDown: "M6 9l6 6 6-6",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  trash: "M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6",
  more: "M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM19 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  kanban: "M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  cal: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  convert: "M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3",
  copy: "M20 9h-9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  left: "M15 18l-6-6 6-6", right: "M9 18l6-6-6-6",
  menu: "M3 6h18M3 12h18M3 18h18",
  check: "M20 6L9 17l-5-5",
  print: "M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z",
};
const ic = (n, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${IP[n] || IP.list}"/></svg>`;

// ---------- picklists
const INDUSTRIES = ["Agriculture", "Automotive", "Chemicals", "Construction", "Education", "Energy", "Financial Services", "Food & Beverage", "Government", "Healthcare", "Hospitality", "Jewellery", "Manufacturing", "Media", "Real Estate", "Retail", "Technology", "Telecom", "Transportation", "Other"];
const LEAD_SOURCES = ["Advertisement", "Chat", "Cold Call", "Employee Referral", "External Referral", "Online Store", "Partner", "Public Relations", "Social Media", "Trade Show", "Web Form"];
const STAGE_PALETTE = ["#8aa4d6", "#6f8fd8", "#4f7be0", "#7b4dd6", "#c77700", "#e08a1e", "#0f8b8d", "#b2457f", "#4a5ea8"];
const DEFAULT_STAGES = [["Qualification", 10], ["Needs Analysis", 20], ["Value Proposition", 40], ["Identify Decision Makers", 60], ["Proposal/Price Quote", 75], ["Negotiation/Review", 90]];
const CLOSED_STAGES = [["Closed Won", 100, "#1f9d61"], ["Closed Lost", 0, "#d23f3f"], ["Closed Lost to Competition", 0, "#a33333"]];
const DEFAULT_PIPELINES = [{ id: "standard", name: "Standard Sales", stages: DEFAULT_STAGES.map(([name, prob]) => ({ name, prob })) }];
function pipelines() { const p = S.settings && S.settings.pipelines; return Array.isArray(p) && p.length ? p : DEFAULT_PIPELINES; }
function pipeById(id) { const ps = pipelines(); return ps.find(p => p.id === id) || ps[0]; }
const pipeIdOf = d => pipeById(d && d.pipelineId).id;
function stagesFor(pid) { const p = pipeById(pid); return [...p.stages.map((x, i) => [x.name, Number(x.prob) || 0, STAGE_PALETTE[i % STAGE_PALETTE.length]]), ...CLOSED_STAGES]; }
function openStagesFor(pid) { return pipeById(pid).stages.map(x => x.name); }
function allStageNames() { const out = []; pipelines().forEach(p => p.stages.forEach(x => { if (!out.includes(x.name)) out.push(x.name); })); CLOSED_STAGES.forEach(x => out.push(x[0])); return out; }
const allOpenStages = () => allStageNames().filter(x => !x.startsWith("Closed"));
const stageProb = (st, pid) => (stagesFor(pid).find(x => x[0] === st) || [0, 0])[1];
function stageColor(st, pid) {
  const hit = stagesFor(pid).find(x => x[0] === st); if (hit) return hit[2];
  for (const p of pipelines()) { const h = stagesFor(p.id).find(x => x[0] === st); if (h) return h[2]; }
  return "#8896ab";
}
const isOpenDeal = d => !String(d.stage || "").startsWith("Closed");

// lead status picklist; "Closed Lost" asks for a reason (lostReason)
const LEAD_STATUSES = ["Not Contacted", "Prospecting", "Engaged", "Qualified", "Negotiation/Proposal Sent", "Closed Won", "Closed Lost", "Junk"];
// statuses that end the follow-up cycle (older names kept so earlier records still count)
const LEAD_DONE = ["Closed Won", "Closed Lost", "Junk", "Converted", "Junk Lead", "Lost Lead", "Not Qualified"];
const needsLostReason = (m, r) => m === "leads" && r && r.leadStatus === "Closed Lost" && !String(r.lostReason || "").trim();

// pill colours for common picklist values
const PILL = {
  // lead status
  "Not Contacted": "", "Attempted to Contact": "amber", "Contact in Future": "violet", "Contacted": "blue", "Pre-Qualified": "green",
  "Not Qualified": "red", "Junk Lead": "red", "Lost Lead": "red",
  Prospecting: "amber", Engaged: "blue", Qualified: "green", "Negotiation/Proposal Sent": "violet", Junk: "red",
  Hot: "red", Warm: "amber", Cold: "blue",
  // task
  "Not Started": "", "In Progress": "blue", Completed: "green", Deferred: "violet", "Waiting for input": "amber",
  Highest: "red", High: "red", Normal: "", Medium: "amber", Low: "blue", Lowest: "blue",
  // quotes/invoices
  Draft: "", Negotiation: "amber", Delivered: "blue", "On Hold": "violet", Confirmed: "teal", "Closed Won": "green", "Closed Lost": "red",
  Created: "", Approved: "teal", Sent: "blue", Paid: "green", Cancelled: "red", Overdue: "red", "Partially Paid": "amber",
  Accepted: "teal", Converted: "green", Expired: "red",
  // campaign
  Planning: "violet", Active: "green", Inactive: "", Complete: "blue",
  // cases
  New: "blue", Escalated: "red", Closed: "green",
  // account type
  Customer: "green", Prospect: "blue", Partner: "violet", Competitor: "red", Reseller: "teal",
  Outbound: "blue", Inbound: "green", Missed: "red",
};
function pill(v) {
  if (v == null || v === "") return `<span class="muted">—</span>`;
  let c = PILL[v];
  if (allStageNames().includes(v)) return `<span class="pill" style="background:${stageColor(v)}1f;color:${stageColor(v)}"><span class="dot"></span>${esc(v)}</span>`;
  return `<span class="pill ${c || ""}">${esc(v)}</span>`;
}

/* ---------- module schema
   field: {k key, l label, t type, o options, req, w wide, lk lookup module, ro readonly, sec section}
   types: text email phone url number currency percent date datetime select textarea lookup owner bool related items auto */
const F = (k, l, t = "text", x = {}) => ({ k, l, t, ...x });
// a lead keeps its name as one "Full Name"; contacts (and older leads) use first + last
const personName = r => (r ? String(r.fullName || [r.firstName, r.lastName].filter(Boolean).join(" ")).trim() : "");
const splitName = full => { const p = String(full || "").trim().split(/\s+/).filter(Boolean); return p.length > 1 ? { firstName: p.slice(0, -1).join(" "), lastName: p[p.length - 1] } : { firstName: "", lastName: p[0] || "" }; };
const ADDR = sec => [F("street", "Street", "text", { sec }), F("city", "City"), F("state", "State"), F("zip", "PIN / Zip code"), F("country", "Country")];
const ACT_MODS = ["leads", "contacts", "accounts", "deals", "campaigns", "cases"];

const MODULES = {
  leads: {
    label: "Leads", one: "Lead", icon: "leads",
    title: r => personName(r) || "(no name)",
    sub: r => [r.title, r.company].filter(Boolean).join(" · "),
    fields: [
      F("fullName", "Full Name", "text", { sec: "Lead Information", req: 1 }),
      F("company", "Company"), F("title", "Title"),
      F("phone", "Phone", "phone", { reqNew: 1 }), F("mobile", "Mobile", "phone"),
      F("phones", "More Phone Numbers", "phones", { w: 1 }),
      F("email", "Email", "email"), F("website", "Website", "url"),
      F("productId", "Product Interested", "lookup", { lk: "products" }),
      F("leadSource", "Lead Source", "select", { o: LEAD_SOURCES }), F("adName", "Ad Name"), F("leadCreatedAt", "Lead Created Time", "datetime", { once: 1 }),
      F("leadStatus", "Lead Status", "select", { o: LEAD_STATUSES, def: "Not Contacted" }),
      F("lostReason", "Lost Reason", "textarea", { w: 1, showIf: r => r.leadStatus === "Closed Lost", reqIf: r => r.leadStatus === "Closed Lost" }),
      F("nfd", "Next Follow-up (NFD)", "datetime"), F("callAttempts", "Call Attempts", "counter"),
      F("trucks", "No. of Trucks", "number"), F("devices", "Devices Needed", "number"),
      F("rating", "Rating", "select", { o: ["Hot", "Warm", "Cold"] }), F("annualRevenue", "Annual Revenue", "currency"),
      F("campaignId", "Campaign Source", "lookup", { lk: "campaigns" }), F("owner", "Lead Owner", "owner"),
      ...ADDR("Address Information"),
      F("description", "Description", "textarea", { sec: "Description Information", w: 1 }),
    ],
    cols: ["_title", "leadCreatedAt", "company", "phone", "state", "adName", "leadStatus", "nfd", "callAttempts", "owner"],
    sort: ["nfd", -1],
    filters: ["leadStatus", "adName", "leadSource", "state", "rating", "owner"],
    views: [
      ["all", "All Leads", () => true],
      ["mine", "My Leads", r => r.owner === S.me],
      ["open", "Open Leads", r => !LEAD_DONE.includes(r.leadStatus)],
      ["fuToday", "Follow-ups Due Today", r => String(r.nfd || "").slice(0, 10) === todayStr()],
      ["fuOver", "Overdue Follow-ups", r => r.nfd && String(r.nfd).slice(0, 10) < todayStr() && !LEAD_DONE.includes(r.leadStatus)],
      ["fuNext", "Upcoming Follow-ups", r => String(r.nfd || "").slice(0, 10) > todayStr()],
      ["hot", "Hot Leads", r => r.rating === "Hot"],
      ["top", "Top Scored (50+)", r => scoreOf("leads", r) >= 50],
      ["week", "Created This Week", r => dayDiff(todayStr(), String(r.createdAt).slice(0, 10)) <= 7],
      ["nc", "Not Contacted", r => r.leadStatus === "Not Contacted"],
      ["junk", "Junk & Lost Leads", r => ["Junk", "Closed Lost", "Junk Lead", "Lost Lead"].includes(r.leadStatus)],
    ],
    related: ["activities", "attachments", "notes"],
  },
  contacts: {
    label: "Contacts", one: "Contact", icon: "contacts",
    title: r => [r.firstName, r.lastName].filter(Boolean).join(" ") || "(no name)",
    sub: r => [r.title, lookupName("accounts", r.accountId)].filter(Boolean).join(" · "),
    fields: [
      F("firstName", "First Name", "text", { sec: "Contact Information" }), F("lastName", "Last Name", "text", { req: 1 }),
      F("accountId", "Account Name", "lookup", { lk: "accounts" }), F("title", "Title"), F("department", "Department"),
      F("email", "Email", "email"), F("phone", "Phone", "phone", { reqNew: 1 }), F("mobile", "Mobile", "phone"),
      F("phones", "More Phone Numbers", "phones", { w: 1 }),
      F("leadSource", "Lead Source", "select", { o: LEAD_SOURCES }), F("nfd", "Next Follow-up (NFD)", "datetime"),
      F("leadStatus", "Lead Status", "select", { o: LEAD_STATUSES }),
      F("lostReason", "Lost Reason", "textarea", { w: 1, showIf: r => r.leadStatus === "Closed Lost", reqIf: r => r.leadStatus === "Closed Lost" }),
      F("owner", "Contact Owner", "owner"),
      ...ADDR("Address Information"),
      F("description", "Description", "textarea", { sec: "Description Information", w: 1 }),
    ],
    cols: ["_title", "accountId", "email", "phone", "title", "owner"],
    filters: ["accountId", "leadSource", "owner"],
    views: [["all", "All Contacts", () => true], ["mine", "My Contacts", r => r.owner === S.me],
      ["week", "Created This Week", r => dayDiff(todayStr(), String(r.createdAt).slice(0, 10)) <= 7]],
    related: ["deals", "quotes", "proformas", "invoices", "cases", "activities", "attachments", "notes"],
  },
  accounts: {
    label: "Accounts", one: "Account", icon: "accounts",
    title: r => r.name || "(no name)",
    sub: r => [r.industry, r.city].filter(Boolean).join(" · "),
    fields: [
      F("name", "Account Name", "text", { req: 1, sec: "Account Information" }), F("website", "Website", "url"),
      F("phone", "Phone", "phone", { reqNew: 1 }), F("industry", "Industry", "select", { o: INDUSTRIES }),
      F("type", "Account Type", "select", { o: ["Analyst", "Competitor", "Customer", "Distributor", "Integrator", "Investor", "Partner", "Press", "Prospect", "Reseller", "Other"] }),
      F("rating", "Rating", "select", { o: ["Hot", "Warm", "Cold"] }),
      F("employees", "Employees", "number"), F("annualRevenue", "Annual Revenue", "currency"),
      F("ownership", "Ownership", "select", { o: ["Private", "Public", "Subsidiary", "Partnership", "Government", "Other"] }),
      F("gstin", "GSTIN / Tax ID"), F("owner", "Account Owner", "owner"),
      ...ADDR("Billing Address"),
      F("description", "Description", "textarea", { sec: "Description Information", w: 1 }),
    ],
    cols: ["_title", "industry", "type", "phone", "city", "owner"],
    filters: ["type", "industry", "rating", "owner"],
    views: [["all", "All Accounts", () => true], ["mine", "My Accounts", r => r.owner === S.me],
      ["cust", "Customers", r => r.type === "Customer"], ["pros", "Prospects", r => r.type === "Prospect"]],
    related: ["contacts", "deals", "quotes", "proformas", "invoices", "cases", "activities", "attachments", "notes"],
  },
  deals: {
    label: "Deals", one: "Deal", icon: "deals",
    title: r => r.name || "(no name)",
    sub: r => [lookupName("accounts", r.accountId), money(r.amount)].filter(Boolean).join(" · "),
    fields: [
      F("name", "Deal Name", "text", { req: 1, sec: "Deal Information" }), F("amount", "Amount", "currency"),
      F("accountId", "Account Name", "lookup", { lk: "accounts" }), F("closingDate", "Closing Date", "date", { req: 1 }),
      F("contactId", "Contact Name", "lookup", { lk: "contacts" }), F("stage", "Stage", "stage", { req: 1 }),
      F("pipelineId", "Pipeline", "pipeline"), F("probability", "Probability (%)", "percent"),
      F("type", "Type", "select", { o: ["New Business", "Existing Business"] }),
      F("leadSource", "Lead Source", "select", { o: LEAD_SOURCES }), F("expectedRevenue", "Expected Revenue", "currency", { ro: 1 }),
      F("campaignId", "Campaign Source", "lookup", { lk: "campaigns" }), F("owner", "Deal Owner", "owner"),
      F("nextStep", "Next Step", "text", { w: 1 }),
      F("description", "Description", "textarea", { sec: "Description Information", w: 1 }),
    ],
    cols: ["_title", "accountId", "amount", "stage", "closingDate", "owner"],
    filters: ["stage", "type", "leadSource", "owner"],
    views: [
      ["all", "All Deals", () => true], ["mine", "My Deals", r => r.owner === S.me],
      ["open", "Open Deals", isOpenDeal],
      ["month", "Closing This Month", r => isOpenDeal(r) && String(r.closingDate).slice(0, 7) === todayStr().slice(0, 7)],
      ["won", "Won Deals", r => r.stage === "Closed Won"], ["lost", "Lost Deals", r => String(r.stage).startsWith("Closed Lost")],
      ["overdue", "Overdue (past closing date)", r => isOpenDeal(r) && r.closingDate && r.closingDate < todayStr()],
    ],
    related: ["quotes", "proformas", "invoices", "activities", "attachments", "notes"],
  },
  tasks: {
    label: "Tasks", one: "Task", icon: "tasks", activity: 1,
    title: r => r.subject || "(no subject)", sub: r => relatedLabel(r),
    fields: [
      F("subject", "Subject", "text", { req: 1, sec: "Task Information", w: 1 }), F("dueDate", "Due Date", "date"),
      F("reminder", "Reminder (pop-up)", "datetime"),
      F("priority", "Priority", "select", { o: ["Highest", "High", "Normal", "Low", "Lowest"], def: "Normal" }),
      F("status", "Status", "select", { o: ["Not Started", "Deferred", "In Progress", "Completed", "Waiting for input"], def: "Not Started" }),
      F("owner", "Task Owner", "owner"), F("related", "Related To", "related", { w: 1 }),
      F("description", "Description", "textarea", { w: 1 }),
    ],
    cols: ["_title", "dueDate", "reminder", "status", "priority", "related", "owner"],
    filters: ["status", "priority", "owner"],
    views: [
      ["open", "Open Tasks", r => r.status !== "Completed"], ["all", "All Tasks", () => true],
      ["mine", "My Open Tasks", r => r.owner === S.me && r.status !== "Completed"],
      ["today", "Due Today", r => r.dueDate === todayStr() && r.status !== "Completed"],
      ["overdue", "Overdue", r => r.dueDate && r.dueDate < todayStr() && r.status !== "Completed"],
      ["done", "Completed", r => r.status === "Completed"],
    ],
    related: ["notes"],
  },
  meetings: {
    label: "Meetings", one: "Meeting", icon: "meetings", activity: 1,
    title: r => r.title || "(no title)", sub: r => [fmtDT(r.start), r.location].filter(Boolean).join(" · "),
    fields: [
      F("title", "Title", "text", { req: 1, sec: "Meeting Information", w: 1 }), F("start", "From", "datetime", { req: 1 }),
      F("end", "To", "datetime"), F("location", "Location"), F("owner", "Host", "owner"),
      F("related", "Related To", "related", { w: 1 }), F("participants", "Participants", "text", { w: 1 }),
      F("description", "Description", "textarea", { w: 1 }),
    ],
    cols: ["_title", "start", "end", "location", "related", "owner"],
    filters: ["owner"],
    views: [["up", "Upcoming Meetings", r => String(r.start).slice(0, 10) >= todayStr()], ["all", "All Meetings", () => true],
      ["mine", "My Meetings", r => r.owner === S.me], ["past", "Past Meetings", r => String(r.start).slice(0, 10) < todayStr()]],
    sort: ["start", 1],
    related: ["notes"],
  },
  calls: {
    label: "Calls", one: "Call", icon: "calls", activity: 1,
    title: r => r.subject || "(no subject)", sub: r => [r.callType, fmtDT(r.callStart)].filter(Boolean).join(" · "),
    fields: [
      F("subject", "Subject", "text", { req: 1, sec: "Call Information", w: 1 }),
      F("callType", "Call Type", "select", { o: ["Outbound", "Inbound", "Missed"], def: "Outbound" }),
      F("callStart", "Call Start Time", "datetime"), F("duration", "Duration (minutes)", "number"),
      F("purpose", "Call Purpose", "select", { o: ["Prospecting", "Administrative", "Negotiation", "Demo", "Project", "Desk"] }),
      F("result", "Call Result", "select", { o: ["Interested", "Not interested", "No response", "Busy", "Requested more info", "Requested call back"] }),
      F("owner", "Call Owner", "owner"), F("related", "Related To", "related", { w: 1 }),
      F("description", "Description / Call Agenda", "textarea", { w: 1 }),
    ],
    cols: ["_title", "callType", "callStart", "duration", "result", "related", "owner"],
    filters: ["callType", "purpose", "result", "owner"],
    views: [["all", "All Calls", () => true], ["mine", "My Calls", r => r.owner === S.me],
      ["sched", "Scheduled Calls", r => String(r.callStart).slice(0, 10) >= todayStr()], ["missed", "Missed Calls", r => r.callType === "Missed"]],
    sort: ["callStart", -1],
    related: ["notes"],
  },
  products: {
    label: "Products", one: "Product", icon: "products",
    title: r => r.name || "(no name)", sub: r => [r.code, money(r.unitPrice)].filter(Boolean).join(" · "),
    fields: [
      F("name", "Product Name", "text", { req: 1, sec: "Product Information", w: 1 }), F("code", "Product Code"), F("hsn", "HSN / SAC Code"),
      F("category", "Product Category", "select", { o: ["Software", "Hardware", "Service", "Subscription", "Training", "Other"] }),
      F("unitPrice", "Unit Price", "currency", { req: 1 }), F("taxPct", "Tax / GST (%)", "percent", { def: 18 }),
      F("qtyInStock", "Qty in Stock", "number"), F("manufacturer", "Manufacturer / Vendor"),
      F("active", "Product Active", "bool", { def: true }), F("owner", "Product Owner", "owner"),
      F("description", "Description", "textarea", { sec: "Description Information", w: 1 }),
    ],
    cols: ["_title", "code", "category", "unitPrice", "taxPct", "active"],
    filters: ["category"],
    views: [["all", "All Products", () => true], ["active", "Active Products", r => r.active !== false]],
    related: ["quotes", "cases"],
  },
  quotes: {
    label: "Quotes", one: "Quote", icon: "quotes", auto: "Q-",
    title: r => r.subject || "(no subject)", sub: r => [r.number, lookupName("accounts", r.accountId)].filter(Boolean).join(" · "),
    fields: [
      F("subject", "Subject", "text", { req: 1, sec: "Quote Information" }), F("number", "Quote Number", "auto"),
      F("stage", "Quote Stage", "select", { o: ["Draft", "Negotiation", "Delivered", "On Hold", "Confirmed", "Closed Won", "Closed Lost"], def: "Draft" }),
      F("validUntil", "Valid Until", "date"), F("dealId", "Deal Name", "lookup", { lk: "deals" }),
      F("accountId", "Account Name", "lookup", { lk: "accounts", req: 1 }), F("contactId", "Contact Name", "lookup", { lk: "contacts" }),
      F("owner", "Quote Owner", "owner"),
      F("items", "Quoted Items", "items", { sec: "Quoted Items", w: 1 }),
      F("terms", "Terms & Conditions", "textarea", { sec: "Terms & Conditions", w: 1 }),
    ],
    cols: ["number", "_title", "stage", "accountId", "grandTotal", "validUntil", "owner"],
    filters: ["stage", "owner"],
    views: [["all", "All Quotes", () => true], ["open", "Open Quotes", r => !["Closed Won", "Closed Lost"].includes(r.stage)],
      ["mine", "My Quotes", r => r.owner === S.me]],
    related: ["invoices", "attachments", "notes"],
  },
  proformas: {
    label: "Proforma Invoices", nav: "Proformas", one: "Proforma", icon: "proformas", auto: "PI-",
    title: r => r.subject || "(no subject)", sub: r => [r.number, lookupName("accounts", r.accountId) || lookupName("leads", r.leadId)].filter(Boolean).join(" · "),
    fields: [
      F("subject", "Subject", "text", { req: 1, sec: "Proforma Information" }), F("number", "Proforma Number", "auto"),
      F("status", "Status", "select", { o: ["Draft", "Sent", "Accepted", "Converted", "Expired", "Cancelled"], def: "Draft" }),
      F("piDate", "Proforma Date", "date", { def: "today" }), F("validUntil", "Valid Until", "date"),
      F("accountId", "Account Name", "lookup", { lk: "accounts" }), F("leadId", "Lead (if no account yet)", "lookup", { lk: "leads" }),
      F("contactId", "Contact Name", "lookup", { lk: "contacts" }), F("dealId", "Deal Name", "lookup", { lk: "deals" }),
      F("owner", "Proforma Owner", "owner"),
      F("items", "Items & Pricing", "items", { sec: "Items & Pricing", w: 1 }),
      F("terms", "Terms & Conditions", "textarea", { sec: "Terms & Conditions", w: 1 }),
    ],
    cols: ["number", "_title", "status", "accountId", "grandTotal", "validUntil", "owner"],
    filters: ["status", "owner"],
    views: [["all", "All Proformas", () => true], ["open", "Open Proformas", r => ["Draft", "Sent", "Accepted"].includes(r.status)],
      ["mine", "My Proformas", r => r.owner === S.me]],
    related: ["invoices", "attachments", "notes"],
  },
  invoices: {
    label: "Invoices", one: "Invoice", icon: "invoices", auto: "INV-",
    title: r => r.subject || "(no subject)", sub: r => [r.number, lookupName("accounts", r.accountId)].filter(Boolean).join(" · "),
    fields: [
      F("subject", "Subject", "text", { req: 1, sec: "Invoice Information" }), F("number", "Invoice Number", "auto"),
      F("status", "Status", "select", { o: ["Created", "Approved", "Sent", "Partially Paid", "Paid", "Cancelled"], def: "Created" }),
      F("invoiceDate", "Invoice Date", "date", { def: "today" }), F("dueDate", "Due Date", "date"),
      F("quoteId", "Quote", "lookup", { lk: "quotes" }), F("proformaId", "Proforma", "lookup", { lk: "proformas" }), F("dealId", "Deal Name", "lookup", { lk: "deals" }),
      F("accountId", "Account Name", "lookup", { lk: "accounts", req: 1 }), F("contactId", "Contact Name", "lookup", { lk: "contacts" }),
      F("owner", "Invoice Owner", "owner"),
      F("items", "Invoiced Items", "items", { sec: "Invoiced Items", w: 1 }),
      F("terms", "Terms & Conditions", "textarea", { sec: "Terms & Conditions", w: 1 }),
    ],
    cols: ["number", "_title", "status", "accountId", "grandTotal", "balanceDue", "dueDate", "owner"],
    filters: ["status", "owner"],
    views: [["all", "All Invoices", () => true], ["unpaid", "Unpaid", r => !["Paid", "Cancelled"].includes(invStatus(r))],
      ["partial", "Partially Paid", r => invStatus(r) === "Partially Paid"],
      ["overdue", "Overdue", r => invOverdue(r)], ["paid", "Paid", r => invStatus(r) === "Paid"]],
    related: ["payments", "attachments", "notes"],
  },
  campaigns: {
    label: "Campaigns", one: "Campaign", icon: "campaigns",
    title: r => r.name || "(no name)", sub: r => [r.type, r.status].filter(Boolean).join(" · "),
    fields: [
      F("name", "Campaign Name", "text", { req: 1, sec: "Campaign Information" }),
      F("type", "Type", "select", { o: ["Advertisement", "Banner Ads", "Conference", "Direct Mail", "Email", "Partner", "Public Relations", "Referral Program", "Telemarketing", "Trade Show", "Webinar", "Others"] }),
      F("status", "Status", "select", { o: ["Planning", "Active", "Inactive", "Complete"], def: "Planning" }),
      F("startDate", "Start Date", "date"), F("endDate", "End Date", "date"),
      F("expectedRevenue", "Expected Revenue", "currency"), F("budgetedCost", "Budgeted Cost", "currency"),
      F("actualCost", "Actual Cost", "currency"), F("expectedResponse", "Expected Response (%)", "percent"),
      F("numSent", "Numbers Sent", "number"), F("owner", "Campaign Owner", "owner"),
      F("description", "Description", "textarea", { sec: "Description Information", w: 1 }),
    ],
    cols: ["_title", "type", "status", "startDate", "endDate", "budgetedCost", "owner"],
    filters: ["type", "status", "owner"],
    views: [["all", "All Campaigns", () => true], ["active", "Active Campaigns", r => r.status === "Active"]],
    related: ["leads", "deals", "activities", "notes"],
  },
  cases: {
    label: "Cases", one: "Case", icon: "cases", auto: "CS-",
    title: r => r.subject || "(no subject)", sub: r => [r.number, lookupName("accounts", r.accountId)].filter(Boolean).join(" · "),
    fields: [
      F("subject", "Subject", "text", { req: 1, sec: "Case Information" }), F("number", "Case Number", "auto"),
      F("status", "Status", "select", { o: ["New", "On Hold", "Escalated", "Closed"], def: "New" }),
      F("priority", "Priority", "select", { o: ["High", "Medium", "Low"], def: "Medium" }),
      F("origin", "Case Origin", "select", { o: ["Email", "Phone", "Web", "Chat"] }),
      F("type", "Type", "select", { o: ["Problem", "Feature Request", "Question"] }),
      F("accountId", "Account Name", "lookup", { lk: "accounts" }), F("contactId", "Contact Name", "lookup", { lk: "contacts" }),
      F("productId", "Product Name", "lookup", { lk: "products" }), F("owner", "Case Owner", "owner"),
      F("description", "Description", "textarea", { sec: "Description Information", w: 1 }),
      F("solution", "Solution", "textarea", { sec: "Solution Information", w: 1 }),
    ],
    cols: ["number", "_title", "status", "priority", "accountId", "owner"],
    filters: ["status", "priority", "origin", "type", "owner"],
    views: [["open", "Open Cases", r => r.status !== "Closed"], ["all", "All Cases", () => true],
      ["mine", "My Cases", r => r.owner === S.me], ["esc", "Escalated", r => r.status === "Escalated"]],
    related: ["activities", "attachments", "notes"],
  },
  invalidleads: {
    // Sheet leads whose phone number or postcode failed validation (migration 0014). Created only
    // by the Sheet import, never by hand; kept out of Leads, its counts and Auto-assign.
    label: "Invalid Leads", one: "Invalid Lead", icon: "leads", noCreate: 1,
    title: r => r.fullName || "(no name)",
    sub: r => [r.reasons, r.state].filter(Boolean).join(" · "),
    fields: [
      F("fullName", "Full Name", "text", { sec: "Lead Information (as received from the Sheet)" }),
      F("phoneNumber", "Phone (as received)", "text", { ro: 1 }), F("postCode", "Postcode (as received)", "text", { ro: 1 }),
      F("email", "Email", "email"), F("city", "City"), F("state", "State"), F("adName", "Ad Name", "text", { ro: 1 }),
      F("leadCreatedAt", "Lead Created Time", "datetime", { ro: 1 }), F("sourceId", "Source Lead ID", "text", { ro: 1 }),
      F("reasons", "Validation Reasons", "text", { ro: 1, w: 1 }),
      F("phone", "Corrected Phone", "phone", { sec: "Corrections" }), F("zip", "Corrected Postcode"),
      F("status", "Status", "select", { o: ["Unassigned", "Assigned"], ro: 1, sec: "Assignment" }),
      F("owner", "Assigned To", "owner", { ro: 1 }), F("assignedBy", "Assigned By", "text", { ro: 1 }), F("assignedAt", "Assigned At", "datetime", { ro: 1 }),
      F("description", "Review Notes", "textarea", { sec: "Notes", w: 1 }),
    ],
    cols: ["_title", "phoneNumber", "postCode", "state", "reasons", "status", "owner", "leadCreatedAt"],
    filters: ["status", "owner", "state"],
    // assigning moves a lead to Leads (migration 0022); the record stays here, linked, under "Moved to Leads"
    views: [["unassigned", "Unassigned", r => !r.leadId && r.status !== "Assigned"], ["moved", "Moved to Leads", r => !!r.leadId],
      ["all", "All Invalid Leads", () => true]],
    related: [],
  },
};
const MOD_KEYS = Object.keys(MODULES);
const COLLECTIONS = [...MOD_KEYS, "notes", "workflows", "reports", "templates", "attachments", "webforms"];
const fieldOf = (m, k) => MODULES[m].fields.find(f => f.k === k) ||
  (k === "grandTotal" ? F("grandTotal", "Grand Total", "currency", { ro: 1 }) : k === "balanceDue" ? F("balanceDue", "Balance Due", "currency", { ro: 1 }) :
    k === "score" ? F("score", "Score", "score", { ro: 1 }) : k === "related" ? F("related", "Related To", "related") :
    k === "createdAt" ? F("createdAt", "Created Time", "datetime") : k === "updatedAt" ? F("updatedAt", "Modified Time", "datetime") : null);

// ---------- global state
const S = {
  data: Object.fromEntries(COLLECTIONS.map(c => [c, []])),
  settings: { company: "HEXAENNEA TECHNOLOGY & SOLUTIONS PRIVATE LIMITED", currency: "INR", users: ["Me"] },
  me: "Me",
  mode: "loading",           // loading | db | demo
  readOnly: false,
  route: "home", detail: null,   // detail: {m, id}
  lv: {},                    // per-module list state
  actTab: "tasks", dealMode: "kanban", calMonth: null,
  report: "b_pipeline",
  loaded: new Set(),
};
const byId = (m, id) => id ? (S.data[m] || []).find(r => r.id === id) : null;
function lookupName(m, id) { const r = byId(m, id); return r ? MODULES[m].title(r) : ""; }
function relatedLabel(r) { if (!r.relatedModule || !r.relatedId) return ""; const n = lookupName(r.relatedModule, r.relatedId); return n ? `${MODULES[r.relatedModule].one}: ${n}` : ""; }

// computed / virtual values
// line discount is either a % of qty x rate or a flat amount; an overall discount comes off before GST
const lineGross = it => (Number(it.qty) || 0) * (Number(it.price) || 0);
const lineDisc = it => it.discType === "%" ? lineGross(it) * (Number(it.discount) || 0) / 100 : (Number(it.discount) || 0);
const lineAmt = it => lineGross(it) - lineDisc(it);
const r2 = x => Math.round(x * 100) / 100;
function lineTotals(r) {
  const items = r.items || [];
  const gross = items.reduce((s, it) => s + lineGross(it), 0);
  const sub = items.reduce((s, it) => s + lineAmt(it), 0);
  const disc = r.discType === "%" ? sub * (Number(r.discount) || 0) / 100 : (Number(r.discount) || 0);
  const taxable = sub - disc;
  const tax = r.noGst ? 0 : taxable * (Number(r.taxPct) || 0) / 100;
  const adj = Number(r.adjustment) || 0;
  return { gross: r2(gross), sub: r2(sub), disc: r2(disc), taxable: r2(taxable), tax: r2(tax), adj, total: r2(taxable + tax + adj), saved: r2(gross - sub + disc) };
}
const itemName = it => it.productId ? (byId("products", it.productId)?.name || "(product removed)") : (it.name || "Item");
const paidOf = r => (r.payments || []).reduce((t, p) => t + (Number(p.amount) || 0), 0);
const balanceOf = r => Math.round((lineTotals(r).total - paidOf(r)) * 100) / 100;
function invStatus(r) {
  if (r.status === "Cancelled") return "Cancelled";
  const total = lineTotals(r).total, paid = paidOf(r);
  if (r.status === "Paid" || (total > 0 && paid >= total - 0.5)) return "Paid";
  if (paid > 0) return "Partially Paid";
  if (r.dueDate && r.dueDate < todayStr()) return "Overdue";
  return r.status === "Partially Paid" ? "Sent" : r.status;
}
const invOverdue = r => !["Paid", "Cancelled"].includes(invStatus(r)) && r.dueDate && r.dueDate < todayStr();
function leadAssignDate(r) {
  if (r.assignedAt) return r.assignedAt;
  if (!r.owner) return "";
  const ev = [...(r.timeline || [])].reverse().find(e => /^Lead Owner changed to /i.test(e?.msg || ""));
  return ev?.at || r.createdAt || "";
}
function getVal(m, r, k) {
  if (k === "_title") return MODULES[m].title(r);
  if (m === "leads" && ["fullName", "firstName", "lastName"].includes(k)) return personName(r);
  if (k === "grandTotal") return lineTotals(r).total;
  if (k === "balanceDue") return r.status === "Paid" ? 0 : balanceOf(r);
  if (k === "score") return scoreOf(m, r);
  if (k === "expectedRevenue" && m === "deals") return Math.round((Number(r.amount) || 0) * (Number(r.probability) || 0) / 100);
  if (k === "related") return relatedLabel(r);
  if (k === "pipelineId" && m === "deals") return pipeIdOf(r);
  // a contact converted before NFD was copied over: take it from the follow-up task made at conversion
  if (k === "nfd" && m === "contacts" && !r.nfd) { const t = (S.data.tasks || []).find(t => t.relatedModule === "contacts" && t.relatedId === r.id && /^Follow up: /.test(t.subject || "") && t.reminder); return t ? t.reminder : r.nfd; }
  return r[k];
}
// display text (plain) of a value — used for sort, search, csv, reports
function plainVal(m, r, k) {
  const f = fieldOf(m, k); const v = getVal(m, r, k);
  if (!f) return v ?? "";
  if (f.t === "lookup") return lookupName(f.lk, v);
  if (f.t === "bool") return v ? "Yes" : "No";
  if (f.t === "phones") return (Array.isArray(v) ? v : []).join(", ");
  if (f.t === "pipeline") return pipeById(v).name;
  return v ?? "";
}
// display html of a value
function showVal(m, r, k, link = true) {
  if (k === "_title") return link ? `<a data-open="${r._m || m}:${r.id}">${esc(MODULES[m].title(r))}</a>` : esc(MODULES[m].title(r));
  const f = fieldOf(m, k); let v = getVal(m, r, k);
  if (m === "invoices" && k === "status") v = invStatus(r);
  if (!f) return esc(v);
  if (v == null || v === "") return `<span class="muted">—</span>`;
  switch (f.t) {
    case "currency": return esc(money(v));
    case "percent": return esc(v) + "%";
    case "number": return esc(num(v));
    case "date": { const o = (k === "dueDate" || k === "closingDate") && v < todayStr() && !isDone(m, r); return `<span class="${o ? "over" : ""}">${esc(fmtDate(v))}</span>`; }
    case "datetime": { const o = (k === "nfd" || k === "reminder") && String(v).slice(0, 16) < localDT(new Date()) && !isDone(m, r); return `<span class="${o ? "over" : ""}">${esc(fmtDT(v))}</span>`; }
    case "select": case "stage": return pill(v);
    case "pipeline": return esc(pipeById(v).name);
    case "score": return scoreChip(v);
    case "owner": return ownerChip(v);
    case "bool": return v ? pill("Active") : pill("Inactive");
    case "counter": return `<b>${esc(num(v))}</b>`;
    case "phones": return (Array.isArray(v) ? v : [v]).filter(Boolean).map(p => `<a href="tel:${esc(String(p).replace(/[^\d+]/g, ""))}">${esc(p)}</a>`).join(" · ") || `<span class="muted">—</span>`;
    case "phone": return `<a href="tel:${esc(String(v).replace(/[^\d+]/g, ""))}">${esc(v)}</a>`;
    case "email": return `<a href="mailto:${esc(v)}" target="_blank" rel="noopener">${esc(v)}</a>`;
    case "url": return `<a href="${esc(/^https?:/.test(v) ? v : "https://" + v)}" target="_blank" rel="noopener">${esc(v)}</a>`;
    case "lookup": { const n = lookupName(f.lk, v); return n ? (link && canOpen(f.lk) ? `<a data-open="${f.lk}:${v}">${esc(n)}</a>` : esc(n)) : `<span class="muted">—</span>`; }
    case "related": return r.relatedModule && byId(r.relatedModule, r.relatedId) ? `<a data-open="${r.relatedModule}:${r.relatedId}">${esc(v)}</a>` : `<span class="muted">—</span>`;
    default: return esc(v);
  }
}
function isDone(m, r) {
  if (m === "tasks") return r.status === "Completed";
  if (m === "deals") return !isOpenDeal(r);
  if (m === "invoices") return ["Paid", "Cancelled"].includes(invStatus(r));
  return false;
}

// ---------- data store (db capability when available, otherwise in-memory demo)
let DB = null;
const writeChains = {};
function queueWrite(path, fn) {
  const prev = writeChains[path] || Promise.resolve();
  const next = prev.catch(() => { }).then(fn);
  writeChains[path] = next;
  return next;
}
function stripRec(r) { const o = clone(r); delete o.id; return o; }
function handleWriteErr(e) {
  console.warn("write failed", e);
  if (e && e.code === "invalid_argument") { S.readOnly = true; toast("You have view-only access — changes can't be saved.", true); renderBanner(); }
  else if (e && e.code === "quota_exceeded") toast("Storage is full — delete some records to add more.", true);
  else if (e && (e.code === "permission_denied" || e.code === "failed_check") && e.message) toast(`Not saved: ${e.message}`, true);
  else toast("Couldn't save the change. Please try again.", true);
}
const Store = {
  put(m, rec) {
    const arr = S.data[m]; const i = arr.findIndex(x => x.id === rec.id);
    if (i >= 0) arr[i] = rec; else arr.push(rec);
    scheduleRender();
    if (S.mode === "db" && DB) {
      const path = `${m}/${rec.id}`; const body = stripRec(rec);
      return queueWrite(path, () => DB.doc(path).set(body)).catch(handleWriteErr);
    }
    return Promise.resolve();
  },
  del(m, id) {
    S.data[m] = S.data[m].filter(x => x.id !== id);
    scheduleRender();
    if (S.mode === "db" && DB) { const path = `${m}/${id}`; return queueWrite(path, () => DB.doc(path).delete()).catch(handleWriteErr); }
    return Promise.resolve();
  },
  saveSettings() {
    scheduleRender();
    if (S.mode === "db" && DB) return queueWrite("config/settings", () => DB.doc("config/settings").set(clone(S.settings))).catch(handleWriteErr);
    return Promise.resolve();
  },
};

function connectDb(db) {
  DB = db; S.mode = "db";
  let gotAny = false;
  const timer = setTimeout(() => { if (!gotAny) { S.slow = true; renderBanner(); } }, 10000);
  const done = () => { if (!gotAny) { gotAny = true; clearTimeout(timer); S.slow = false; renderBanner(); } };
  for (const c of COLLECTIONS) {
    db.collection(c).onSnapshot(snap => {
      S.data[c] = snap.docs.map(d => ({ ...clone(d.data() || {}), id: d.id }));
      S.loaded.add(c);
      if (!snap.metadata.fromCache) done();
      scheduleRender();
    }, err => { console.warn("snapshot error", c, err); S.loaded.add(c); done(); if (err.code === "revoked") { S.readOnly = true; renderBanner(); } scheduleRender(); });
  }
  db.doc("config/settings").onSnapshot(snap => {
    if (snap.exists) { S.settings = { ...S.settings, ...clone(snap.data()) }; ensureMe(); applyCustomFields(); }
    S.loaded.add("settings"); scheduleRender();
  }, err => { console.warn(err); S.loaded.add("settings"); scheduleRender(); });
}
function startDemo() {
  S.mode = "demo";
  const sd = clone(SAMPLE);
  S.settings = sd.settings; applyCustomFields();
  for (const c of COLLECTIONS) S.data[c] = sd[c] || [];
  if (!S.data.templates.length) S.data.templates = clone(DEFAULT_TEMPLATES);
  COLLECTIONS.forEach(c => S.loaded.add(c)); S.loaded.add("settings");
  ensureMe(); renderBanner(); scheduleRender();
}
function ensureMe() {
  if (window.HEX_USER) { S.me = window.HEX_USER.name; return; } // signed-in user (deployed version)
  let saved = null; try { saved = localStorage.getItem("hex.me"); } catch (e) { }
  const users = S.settings.users || [];
  S.me = users.includes(saved) ? saved : (users.includes(S.me) ? S.me : users[0] || "Me");
}
const isLoaded = () => S.mode === "demo" || COLLECTIONS.every(c => S.loaded.has(c));

// ---------- record lifecycle (create / update / delete) with timeline + workflow rules
function nextNumber(m) {
  const pre = MODULES[m].auto; let max = 1000;
  for (const r of S.data[m]) { const n = parseInt(String(r.number || "").replace(pre, ""), 10); if (n > max) max = n; }
  return pre + (max + 1);
}
const tlEntry = msg => ({ at: nowStr(), by: S.me, msg });
function guard() { if (S.readOnly) { toast("You have view-only access to this CRM.", true); return false; } return true; }

function saveRecord(m, rec, isNew, opts = {}) {
  if (!guard()) return null;
  const old = isNew ? null : byId(m, rec.id);
  if (!opts.skipPerm) {
    if (isNew && !canCreate(m)) { toast(`You don't have permission to create ${MODULES[m].label.toLowerCase()}.`, true); return null; }
    if (!isNew && !canEdit(m, old)) { toast(`You don't have permission to edit ${MODULES[m].label.toLowerCase()}.`, true); return null; }
  }
  rec = clone(rec);
  if (isNew) {
    rec.id = rec.id || uid(m.slice(0, 3));
    rec.createdAt = nowStr();
    if (rec.owner === AUTO_OWNER || opts.auto) rec.owner = autoAssign(m, rec) || (rec.owner === AUTO_OWNER ? "" : rec.owner);
    rec.owner = rec.owner || S.me;
    if (!isManagerUp() && OWNED_MODULES.has(m)) rec.owner = S.me; // Sales Reps own what they create (the database enforces it)
    if (m === "leads" && rec.owner && !rec.assignedAt) rec.assignedAt = rec.createdAt;
    if (MODULES[m].auto && !rec.number) rec.number = nextNumber(m);
    rec.timeline = [tlEntry(opts.createdMsg || "Record created")];
  } else {
    // only Managers and Admins hand records over (Marketing also assigns invalid leads)
    if (!isManagerUp() && OWNED_MODULES.has(m) && old && !(m === "invalidleads" && canAssignInvalid())) rec.owner = old.owner;
    if (m === "leads" && old && (rec.owner || "") !== (old.owner || "")) {
      if (rec.owner) rec.assignedAt = nowStr();
      else delete rec.assignedAt;
    }
    const changes = [];
    for (const f of MODULES[m].fields) {
      if (["items", "auto"].includes(f.t) || f.ro) continue;
      const a = f.t === "related" ? relatedLabel(old || {}) : plainVal(m, old || {}, f.k);
      const b = f.t === "related" ? relatedLabel(rec) : plainVal(m, rec, f.k);
      if (String(a ?? "") !== String(b ?? "")) changes.push(f.t === "textarea" ? `${f.l} updated` : `${f.l} changed to "${b === "" ? "—" : b}"`);
    }
    if (["quotes", "proformas", "invoices"].includes(m)) { if (JSON.stringify(old?.items) !== JSON.stringify(rec.items) || old?.taxPct !== rec.taxPct || !!old?.noGst !== !!rec.noGst || old?.adjustment !== rec.adjustment || old?.discount !== rec.discount || old?.discType !== rec.discType) changes.push(`Items & pricing updated — total ${money(lineTotals(rec).total)}`); }
    if (old && JSON.stringify(old.phones || []) !== JSON.stringify(rec.phones || []) && !changes.some(c => c.startsWith("More Phone"))) changes.push("Phone numbers updated");
    if (!changes.length && !opts.force) return rec;
    rec.timeline = [...(old?.timeline || []), ...changes.map(tlEntry)].slice(-60);
  }
  if (m === "deals") { rec.pipelineId = pipeIdOf(rec); if (!stagesFor(rec.pipelineId).some(x => x[0] === rec.stage)) rec.stage = openStagesFor(rec.pipelineId)[0]; }
  if (m === "deals" && (isNew || old?.stage !== rec.stage) && !opts.keepProb) rec.probability = stageProb(rec.stage, rec.pipelineId);
  rec.updatedAt = nowStr();
  const extra = runWorkflows(m, rec, old, isNew);
  Store.put(m, rec);
  extra.forEach(fn => fn());
  if (m === "contacts" && old && rec.nfd && String(rec.nfd).slice(0, 16) !== String(old.nfd || "").slice(0, 16)) syncContactFollowUp(rec);
  return rec;
}
// a contact's Next Follow-up date moves its open "Follow up" task (the pop-up reminder), or adds one
function syncContactFollowUp(c) {
  const when = String(c.nfd).slice(0, 16);
  const t = S.data.tasks.find(t => t.relatedModule === "contacts" && t.relatedId === c.id && /^Follow up: /.test(t.subject || "") && t.status !== "Completed");
  if (t) { if (t.reminder !== when && canEdit("tasks", t)) saveRecord("tasks", { ...clone(t), dueDate: when.slice(0, 10), reminder: when }, false); return; }
  if (canCreate("tasks")) saveRecord("tasks", { subject: `Follow up: ${MODULES.contacts.title(c)}`, dueDate: when.slice(0, 10), reminder: when, priority: "High", status: "Not Started", relatedModule: "contacts", relatedId: c.id, owner: c.owner || S.me }, true, { createdMsg: "Follow-up from the contact's Next Follow-up date" });
}
function deleteRecord(m, id) {
  const rec = byId(m, id);
  if (!guard() || !canDelete(m, rec)) { toast("You don't have permission to delete this record.", true); return; }
  Store.del(m, id);
  // clean up notes attached to the record. The database removes them with the record (on delete
  // cascade), and only an Admin may delete notes directly, so other roles just drop them locally.
  if (isAdmin()) S.data.notes.filter(n => n.module === m && n.recordId === id).forEach(n => Store.del("notes", n.id));
  else S.data.notes = S.data.notes.filter(n => !(n.module === m && n.recordId === id));
}

// workflow engine — returns follow-up actions (run after the record is saved)
function condMatch(m, rec, c) {
  if (!c || !c.field) return true;
  const v = String(plainVal(m, rec, c.field) ?? "").toLowerCase(); const t = String(c.value ?? "").toLowerCase();
  switch (c.op) {
    case "is": return v === t;
    case "is not": return v !== t;
    case "contains": return v.includes(t);
    case "is empty": return v === "";
    case "is not empty": return v !== "";
    case ">": return Number(getVal(m, rec, c.field)) > Number(c.value);
    case "<": return Number(getVal(m, rec, c.field)) < Number(c.value);
  }
  return false;
}
function runWorkflows(m, rec, old, isNew) {
  const after = [];
  for (const w of S.data.workflows) {
    if (!w.active || w.module !== m) continue;
    const trig = w.trigger === "create_or_edit" || (w.trigger === "create" && isNew) || (w.trigger === "edit" && !isNew);
    if (!trig) continue;
    if (!condMatch(m, rec, w.condition)) continue;
    // on edit, only fire when the condition just became true (avoids repeat firing)
    if (!isNew && old && w.condition?.field && condMatch(m, old, w.condition)) continue;
    rec.timeline = [...(rec.timeline || []), { at: nowStr(), by: "Workflow", msg: `Workflow "${w.name}" executed` }];
    for (const a of w.actions || []) {
      if (a.type === "field" && a.field) {
        const f = fieldOf(m, a.field);
        rec[a.field] = f && ["number", "currency", "percent"].includes(f.t) ? Number(a.value) : a.value;
        if (m === "deals" && a.field === "stage") rec.probability = stageProb(rec.stage, rec.pipelineId);
      }
      if (a.type === "task") {
        after.push(() => {
          const relM = ACT_MODS.includes(m) ? m : null;
          const t = { subject: `${a.subject}${relM ? "" : " – " + MODULES[m].title(rec)}`, dueDate: addDays(todayStr(), Number(a.dueDays) || 0), priority: a.priority || "Normal", status: "Not Started", owner: rec.owner || S.me, relatedModule: relM || "", relatedId: relM ? rec.id : "", description: `Created by workflow rule "${w.name}"` };
          saveRecord("tasks", t, true, { createdMsg: `Created by workflow "${w.name}"` });
        });
      }
    }
    if ((w.actions || []).some(a => a.type === "task")) after.push(() => toast(`Workflow “${w.name}” created a task`));
  }
  return after;
}


// =====================================================================
// Roles, custom fields, lead scoring, auto-assignment
// =====================================================================
const ROLES = ["Admin", "Manager", "Sales Rep", "Marketing"];
// signed in: the person's own role comes from their sign-in; anyone else unknown counts as the least access (Sales Rep).
// Preview mode (no sign-in) keeps the original single-user default, Admin.
const roleOf = name => (window.HEX_USER && name === window.HEX_USER.name) ? window.HEX_USER.role : ((S.settings.roles || {})[name] || (window.HEX_USER ? "Sales Rep" : "Admin"));
const myRole = () => roleOf(S.me);
const isAdmin = () => myRole() === "Admin";
const isManagerUp = () => ["Admin", "Manager"].includes(myRole());
// Marketing: sees only the Leads page (valid leads view-only) and assigns invalid leads (migration 0014)
const isMarketing = () => myRole() === "Marketing";
const canAssignInvalid = () => isAdmin() || isMarketing();
const canAutoAssign = () => isAdmin() || isMarketing() || (isManagerUp() && (canCreateSub("leads.assign") || canEditSub("leads.assign"))); // "Auto-assign today's leads"
const canSeeInvalid = () => isAdmin() || isMarketing() || (isManagerUp() && canViewSub("leads.invalid")); // reps work the moved lead in Leads
const MARKETING_ROUTES = ["leads", "invalidleads"];
// ---- Reminders page: follow-ups due today and overdue (open leads + leads converted to contacts)
function fuAll() {
  const leads = vis("leads").filter(r => r.nfd && !LEAD_DONE.includes(r.leadStatus)).map(r => ({ m: "leads", r, nfd: String(r.nfd), name: MODULES.leads.title(r), status: r.leadStatus || "—" }));
  const cons = fuContacts().map(c => ({ m: "contacts", r: c, nfd: c.nfd, name: c.fullName, status: "Converted to Contact" }));
  return [...leads, ...cons].filter(x => /^\d{4}-\d\d-\d\d/.test(x.nfd));
}
const fuDue = () => { const t = todayStr(); return fuAll().filter(x => x.nfd.slice(0, 10) <= t); };
function remItems() {
  // every follow-up the user can see: open leads with a date, "Follow up" tasks (pending or done), contacts with a date but no task
  const now = localDT(new Date()), items = [];
  // same rule as the Leads page: overdue = the date is before today (a follow-up later today, or earlier today, is "today")
  const st = (when, done) => done ? "Completed" : String(when).slice(0, 10) < todayStr() ? "Overdue" : "Pending";
  vis("leads").filter(r => r.nfd && !LEAD_DONE.includes(r.leadStatus)).forEach(r => items.push({ m: "leads", id: r.id, title: `Follow up: ${MODULES.leads.title(r)}`, desc: [`Lead · ${r.leadStatus || "—"}`, r.phone].filter(Boolean).join(" · "), when: String(r.nfd), status: st(r.nfd), owner: r.owner }));
  const withTask = new Set();
  vis("tasks").filter(t => /^Follow up: /.test(t.subject || "") && (t.reminder || t.dueDate)).forEach(t => {
    const rel = t.relatedModule && byId(t.relatedModule, t.relatedId); if (t.relatedModule === "contacts") withTask.add(t.relatedId);
    const when = String(rel && t.relatedModule === "contacts" && rel.nfd && t.status !== "Completed" ? rel.nfd : t.reminder || t.dueDate);
    items.push({ m: rel ? t.relatedModule : "tasks", id: rel ? rel.id : t.id, title: t.subject, desc: [rel ? `${MODULES[t.relatedModule].one}${rel.phone ? " · " + rel.phone : ""}` : "Task", t.description].filter(Boolean).join(" · "), when, status: st(when, t.status === "Completed"), owner: t.owner });
  });
  vis("contacts").filter(c => c.nfd && !withTask.has(c.id)).forEach(c => items.push({ m: "contacts", id: c.id, title: `Follow up: ${MODULES.contacts.title(c)}`, desc: ["Contact", c.phone].filter(Boolean).join(" · "), when: String(c.nfd), status: st(c.nfd), owner: c.owner }));
  return items.filter(x => /^\d{4}-\d\d-\d\d/.test(x.when));
}
function renderReminders() {
  const t = todayStr();
  const all = remItems().filter(x => x.status === "Overdue" || x.when.slice(0, 10) === t)
    .map(x => (x.status !== "Overdue" && x.when.slice(0, 10) === t ? { ...x, day: "today" } : x));
  const tab = ["all", "today", "overdue", "completed"].includes(S.remTab) ? S.remTab : "all", q = (S.remQ || "").trim().toLowerCase();
  const n = k => all.filter(x => x.status === k).length;
  let rows = all.filter(x => tab === "all" || (tab === "today" ? x.day === "today" : x.status.toLowerCase() === tab));
  if (q) rows = rows.filter(x => [x.title, x.desc, x.owner].join(" ").toLowerCase().includes(q));
  // overdue: newest first; pending: soonest first; completed: latest first
  const rank = { Overdue: 0, Pending: 1, Completed: 2 };
  rows.sort((a, b) => rank[a.status] - rank[b.status] || (a.status === "Pending" ? a.when.localeCompare(b.when) : b.when.localeCompare(a.when)));
  const PER = 25, pages = Math.max(1, Math.ceil(rows.length / PER)), pg = Math.min(S.remPage || 0, pages - 1);
  const page = rows.slice(pg * PER, pg * PER + PER);
  const kpi = (cls, icon, num, label) => `<div class="remK ${cls}"><span class="remI">${ic(icon)}</span><div><b>${num}</b><span>${label}</span></div></div>`;
  const stIcon = { Pending: "clock", Overdue: "bell", Completed: "check" };
  const tabs = [["all", "All"], ["today", "Today"], ["overdue", "Overdue"], ["completed", "Completed"]];
  const body = page.map((x, i) => `<tr data-row="${x.m}:${x.id}"><td class="remN">${pg * PER + i + 1}</td><td><a data-open="${x.m}:${x.id}">${esc(x.title)}</a>${isManagerUp() && x.owner ? `<div class="muted remO">${esc(x.owner)}</div>` : ""}</td><td class="remD">${esc(x.desc || "—")}</td>
    <td><div class="remW">${ic("cal")}${esc(fmtDate(x.when.slice(0, 10)))}</div>${x.when.length > 10 ? `<div class="remW">${ic("clock")}${esc(fmtDT(x.when).split(", ").pop())}</div>` : ""}</td>
    <td><span class="remS ${x.status.toLowerCase()}">${ic(stIcon[x.status])}${x.status}</span></td></tr>`).join("");
  return `<div class="remPage"><div class="ph"><div><h1>Reminders</h1><div class="muted" style="margin-top:3px">Today's follow-ups and overdue follow-ups</div></div></div>
    <div class="remKpis">${kpi("tot", "cal", all.length, "Total Reminders")}${kpi("pend", "clock", all.filter(x => x.day === "today").length, "Today's Follow-ups")}${kpi("over", "bell", n("Overdue"), "Overdue")}${kpi("done", "check", n("Completed"), "Completed Today")}</div>
    <div class="remBar"><div class="remTabs">${tabs.map(([k, l]) => `<button class="${tab === k ? "on" : ""}" data-act="remTab" data-v="${k}">${l}</button>`).join("")}</div>
      <label class="remQ">${ic("search")}<input placeholder="Search reminders…" value="${esc(S.remQ || "")}" data-input="remq" data-keep="remq"></label></div>
    <div class="card remCardT">${page.length ? `<div class="tblWrap"><table class="t remT"><thead><tr><th class="nos">#</th><th class="nos">Title</th><th class="nos">Description</th><th class="nos">Date &amp; Time</th><th class="nos">Status</th></tr></thead><tbody>${body}</tbody></table></div>` : `<div class="cardB muted" style="padding:28px;text-align:center">No reminders here.</div>`}
    <div class="remFoot"><span class="muted">Showing ${rows.length ? pg * PER + 1 : 0} – ${pg * PER + page.length} of ${rows.length} reminders</span><span class="sp"></span>${pages > 1 ? `<button class="btn sm" data-act="remPage" data-v="${pg - 1}" ${pg ? "" : "disabled"}>‹</button><span class="muted">${pg + 1} / ${pages}</span><button class="btn sm" data-act="remPage" data-v="${pg + 1}" ${pg < pages - 1 ? "" : "disabled"}>›</button>` : ""}</div></div></div>`;
}
// Role-Based Tab & Submodule Access Management (UI in Settings -> Users & roles).
// Only an Admin can give or remove permissions via checking and unchecking the UI checkboxes.
// Stored in S.settings.roleAccess = { role: { key: { v, c, e, d } } } and mirrored to
// S.settings.rolePerms for compatibility. Main tab labels are read dynamically from MODULES.
const PERM_OPS = [["v", "View"], ["c", "Create"], ["e", "Edit"], ["d", "Delete"]];
const PERM_ROLES = ["Manager", "Sales Rep"];
const modLabel = (k, fallback) => MODULES[k]?.label || fallback;
const ACCESS_TREE = [
  { k: "home", l: "Home", subs: [{ k: "home.dashboard", l: "Dashboard Overview" }, { k: "home.leadActivity", l: "Lead Activity & Performance" }] },
  { k: "leads", l: modLabel("leads", "Leads"), subs: [{ k: "leads.records", l: "Lead Management" }, { k: "leads.import", l: "Lead Import & Export" }, { k: "leads.assign", l: "Lead Assignment" }, { k: "leads.invalid", l: modLabel("invalidleads", "Invalid Leads") }] },
  { k: "contacts", l: modLabel("contacts", "Contacts"), subs: [{ k: "contacts.records", l: "Contact Management" }, { k: "contacts.import", l: "Contact Import & Export" }] },
  { k: "accounts", l: modLabel("accounts", "Accounts"), subs: [{ k: "accounts.records", l: "Account Management" }, { k: "accounts.import", l: "Account Import & Export" }] },
  { k: "deals", l: modLabel("deals", "Deals"), subs: [{ k: "deals.records", l: "Deal Management" }, { k: "deals.import", l: "Deal Import & Export" }] },
  { k: "activities", l: "Activities", subs: [{ k: "activities.tasks", l: modLabel("tasks", "Tasks") }, { k: "activities.meetings", l: modLabel("meetings", "Meetings") }, { k: "activities.calls", l: modLabel("calls", "Calls") }, { k: "activities.calendar", l: "Calendar" }] },
  { k: "products", l: modLabel("products", "Products"), subs: [{ k: "products.records", l: "Product Catalog" }, { k: "products.import", l: "Product Import & Export" }] },
  { k: "quotes", l: modLabel("quotes", "Quotes"), subs: [{ k: "quotes.records", l: "Quote Management" }] },
  { k: "proformas", l: modLabel("proformas", "Proformas"), subs: [{ k: "proformas.records", l: "Proforma Invoices" }] },
  { k: "invoices", l: modLabel("invoices", "Invoices"), subs: [{ k: "invoices.records", l: "Invoice Management" }, { k: "invoices.payments", l: "Payment Recording" }] },
  { k: "campaigns", l: modLabel("campaigns", "Campaigns"), subs: [{ k: "campaigns.records", l: "Campaign Management" }, { k: "campaigns.import", l: "Campaign Import & Export" }] },
  { k: "cases", l: modLabel("cases", "Cases"), subs: [{ k: "cases.records", l: "Case Management" }, { k: "cases.import", l: "Case Import & Export" }] },
  { k: "reports", l: "Reports", subs: [{ k: "reports.builtin", l: "Built-in Reports" }, { k: "reports.custom", l: "Custom Reports" }] },
  { k: "forecasts", l: "Forecasts", subs: [{ k: "forecasts.view", l: "Sales Forecasts" }, { k: "forecasts.targets", l: "Sales Targets" }] },
  { k: "templates", l: "Templates", subs: [{ k: "templates.whatsapp", l: "WhatsApp Templates" }, { k: "templates.email", l: "Email Templates" }] },
  { k: "automation", l: "Automation", subs: [{ k: "automation.workflows", l: "Workflow Rules" }, { k: "automation.assign", l: "Assignment Rules" }, { k: "automation.scoring", l: "Scoring Rules" }, { k: "automation.webforms", l: "Web Forms" }] },
  { k: "settings", l: "Settings", subs: [{ k: "settings.company", l: "Company & invoicing" }, { k: "settings.users", l: "Users & roles" }, { k: "settings.pipelines", l: "Pipelines" }, { k: "settings.fields", l: "Custom fields" }, { k: "settings.data", l: "Data" }] },
];
const PERM_MODULES = ACCESS_TREE.map(x => [x.k, x.l]);
const ACCESS_MAP = Object.fromEntries(ACCESS_TREE.map(x => [x.k, x]));
const FULL_CRUD = { v: true, c: true, e: true, d: true };
const NO_CRUD = { v: false, c: false, e: false, d: false };
function defaultCrud(role, key) {
  const parent = key.split(".")[0];
  if (role === "Admin") return { ...FULL_CRUD };
  if (parent === "templates") return { ...NO_CRUD };
  if (role === "Sales Rep") {
    if (["products", "campaigns", "automation", "settings"].includes(parent)) return { ...NO_CRUD };
    if (key.endsWith(".import") || ["leads.invalid", "leads.assign"].includes(key)) return { ...NO_CRUD };
    if (key === "forecasts.targets") return { v: true, c: false, e: false, d: false };
    return { v: true, c: true, e: true, d: false };
  }
  if (["settings.company", "settings.users", "settings.fields", "settings.data"].includes(key)) return { v: true, c: false, e: false, d: false };
  return { v: true, c: true, e: true, d: false };
}
// Ticks the database would refuse anyway, so the grid greys them out and they never save as on:
// - Sales Reps: Products, Campaigns, Automation (workflows, web forms) and Settings are written only
//   by Managers and Admins (migration 0005), templates only by Admins (0016), lead assignment and
//   invalid-lead assignment by Admin / Manager / Marketing (0021, 0014), and imports are for Admins
//   and Managers only (export stays under View)
// - Managers: templates (Admin-only, 0016) and the Admin-only settings (company, users, custom fields, data)
const WRITE_OPS = ["c", "e", "d"];
function lockedOps(role, key) {
  if (role === "Admin" || role === "Marketing" || ACCESS_MAP[key]) return [];
  const parent = key.split(".")[0];
  if (role === "Manager") {
    if (parent === "templates" || ["settings.company", "settings.users", "settings.fields", "settings.data"].includes(key)) return WRITE_OPS;
    return [];
  }
  if (["products", "campaigns", "automation", "settings", "templates"].includes(parent)) return WRITE_OPS;
  if (key.endsWith(".import") || ["leads.assign", "leads.invalid", "forecasts.targets"].includes(key)) return WRITE_OPS;
  return [];
}
function permCrud(role, key, source = S.settings) {
  const p = permCrudBase(role, key, source);
  for (const op of lockedOps(PERM_ROLES.includes(role) || role === "Admin" || role === "Marketing" ? role : "Sales Rep", key)) p[op] = false;
  return p;
}
function permCrudBase(role, key, source = S.settings) {
  if (role === "Admin") return { ...FULL_CRUD };
  if (role === "Marketing") {
    if (key === "leads" || key === "leads.records") return { v: true, c: false, e: false, d: false };
    if (key === "leads.invalid") return { v: true, c: false, e: true, d: false };
    if (key === "leads.assign") return { v: true, c: true, e: true, d: false };
    return { ...NO_CRUD };
  }
  const r = PERM_ROLES.includes(role) ? role : "Sales Rep";
  const src = source && source.roleAccess ? source : { roleAccess: source || {}, rolePerms: S.settings.rolePerms };
  const ra = ((src.roleAccess || {})[r]) || {};
  const rp = ((src.rolePerms || {})[r]) || {};
  const parentNode = ACCESS_MAP[key];
  if (parentNode && parentNode.subs?.length) {
    const subs = parentNode.subs.map(s => permCrud(r, s.k, source));
    return { v: subs.some(x => x.v), c: subs.some(x => x.c), e: subs.some(x => x.e), d: subs.some(x => x.d) };
  }
  const parent = key.split(".")[0];
  const saved = ra[key] || (key.includes(".") ? null : ra[parent]);
  if (saved && typeof saved === "object") {
    const def = defaultCrud(r, key);
    return {
      v: typeof saved.v === "boolean" ? saved.v : def.v,
      c: typeof saved.c === "boolean" ? saved.c : def.c,
      e: typeof saved.e === "boolean" ? saved.e : def.e,
      d: typeof saved.d === "boolean" ? saved.d : def.d,
    };
  }
  if (typeof rp[parent] === "boolean") {
    if (!rp[parent]) return { ...NO_CRUD };
    return { ...defaultCrud(r, key), v: true };
  }
  return defaultCrud(r, key);
}
const routeKey = k => (["tasks", "meetings", "calls"].includes(k) ? "activities" : k === "invalidleads" ? "leads" : k);
function canOpenAs(role, key, source = S.settings) {
  key = routeKey(key);
  if (role === "Admin") return true;
  if (role === "Marketing") return MARKETING_ROUTES.includes(key);
  if (!ACCESS_MAP[key]) return true;
  return permCrud(role, key, source).v;
}
const canOpen = key => canOpenAs(myRole(), key);
const canViewSub = (key, role = myRole()) => permCrud(role, key).v;
const canCreateSub = (key, role = myRole()) => { const p = permCrud(role, key); return p.v && p.c; };
const canEditSub = (key, role = myRole()) => { const p = permCrud(role, key); return p.v && p.e; };
const canDeleteSub = (key, role = myRole()) => { const p = permCrud(role, key); return p.v && p.d; };
function modSubKey(m) {
  if (["tasks", "meetings", "calls"].includes(m)) return "activities." + m;
  if (m === "invalidleads") return "leads.invalid";
  if (["workflows", "webforms"].includes(m)) return "automation." + m;
  if (m === "reports") return "reports.custom";
  if (m === "templates") return "templates." + (S.tplTab || "whatsapp");
  return m + ".records";
}
const canCreate = m => !noCreate(m) && canTouch(m, null) && canCreateSub(modSubKey(m));
const canEdit = (m, r) => canTouch(m, r) && canEditSub(modSubKey(m));
function canDelete(m, r = null) {
  if (!canDeleteSub(modSubKey(m))) return false;
  if (isAdmin()) return true;
  if (isMarketing()) return false;
  if (isManagerUp()) return true;
  return !OWNED_MODULES.has(m) || !r || r.owner === S.me;
}
const hasImportSub = m => !!(ACCESS_MAP[m]?.subs || []).some(s => s.k === m + ".import");
const canImportMod = m => !DOC_MODS.includes(m) && !noCreate(m) && isManagerUp() && (hasImportSub(m) ? canCreateSub(m + ".import") : canCreate(m));
const canExportMod = m => !isMarketing() && (isAdmin() || (hasImportSub(m) ? canViewSub(m + ".import") : isManagerUp()));
// Sales reps only see records they own in these modules
const OWNED_MODULES = new Set(["leads", "contacts", "accounts", "deals", "quotes", "proformas", "invoices", "cases", "tasks", "meetings", "calls", "invalidleads"]);
const noCreate = m => !!MODULES[m]?.noCreate; // records that only an import creates
function vis(m) {
  const arr = S.data[m] || [];
  if (isManagerUp() || !OWNED_MODULES.has(m)) return arr;
  if (isMarketing() && MARKETING_ROUTES.includes(m)) return arr;
  return arr.filter(r => r.owner === S.me);
}
const MGR_WRITE = new Set(["products", "campaigns"]); // the database enforces this too
function canTouch(m, r) { if (isMarketing()) return false; if (MGR_WRITE.has(m)) return isManagerUp() || canCreateSub(m + ".records") || canEditSub(m + ".records"); return isManagerUp() || !OWNED_MODULES.has(m) || !r || r.owner === S.me; }
function needRole(test, msg) { if (!test()) { toast(msg || "Your role doesn't allow this. Ask an Admin.", true); return false; } return true; }

// ---- custom fields (defined per module in Settings → Fields)
const CF_TYPES = { text: "Single line", textarea: "Multi-line", number: "Number", currency: "Currency", percent: "Percent", date: "Date", select: "Pick list", bool: "Checkbox", email: "Email", phone: "Phone", url: "URL" };
for (const m of Object.keys(MODULES)) { MODULES[m].baseFields = MODULES[m].fields.slice(); MODULES[m].baseCols = MODULES[m].cols.slice(); }
function applyCustomFields() {
  const cf = S.settings.customFields || {};
  for (const m of Object.keys(MODULES)) {
    const list = (cf[m] || []).filter(f => f && f.k && f.l).map((f, i) => ({ k: f.k, l: f.l, t: f.t || "text", o: f.t === "select" ? (f.o || []) : undefined, custom: 1, sec: i === 0 ? "Additional Information" : undefined, w: f.t === "textarea" ? 1 : undefined, list: !!f.list }));
    MODULES[m].fields = [...MODULES[m].baseFields, ...list];
    MODULES[m].cols = [...MODULES[m].baseCols, ...list.filter(f => f.list).map(f => f.k)];
  }
}

// ---- lead scoring: rules give or take points; score is computed live
const SCORE_MODULES = ["leads", "contacts", "deals"];
function scoreOf(m, r) {
  const rules = (S.settings.scoring || []).filter(x => x.module === m && x.field);
  if (!rules.length) return 0;
  let s = 0;
  for (const x of rules) if (condMatch(m, r, x)) s += Number(x.points) || 0;
  return s;
}
function scoreChip(v) {
  v = Number(v) || 0;
  const c = v >= 50 ? "green" : v >= 20 ? "amber" : v < 0 ? "red" : "";
  return `<span class="pill ${c}" title="Score">★ ${v}</span>`;
}

// ---- auto-assignment (round robin, with optional rules first)
const AUTO_OWNER = "__auto";
const ASSIGN_MODULES = ["leads", "cases"];
const isUserActive = u => (S.settings.userStatus || {})[u] !== "Inactive";
function assignCfg(m) { return ((S.settings.assign || {})[m]) || { mode: "off", users: [], rules: [], next: 0 }; }
function autoAssign(m, rec) {
  const c = assignCfg(m);
  if (!c || c.mode === "off") return null;
  const users = S.settings.users || [];
  for (const x of c.rules || []) if (x.user && users.includes(x.user) && isUserActive(x.user) && condMatch(m, rec, x)) return x.user;
  const pool = (c.users || []).filter(u => users.includes(u) && isUserActive(u));
  if (!pool.length) return null;
  const i = (Number(c.next) || 0) % pool.length;
  S.settings.assign = { ...(S.settings.assign || {}), [m]: { ...c, next: i + 1 } };
  Store.saveSettings();
  return pool[i];
}

/* =====================================================================
   HEX CRM — shell, list views, kanban, record detail, forms
   ===================================================================== */

// ---------- render scheduling with focus preservation
let renderQueued = false;
function scheduleRender() { if (renderQueued) return; renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); }
function render() {
  const a = document.activeElement; const keep = a && a.dataset && a.dataset.keep;
  const selS = keep ? a.selectionStart : null, selE = keep ? a.selectionEnd : null;
  renderNav();
  const c = $("#content"); const st = c.scrollTop;
  c.innerHTML = isLoaded() ? renderPage() : `<div class="loading"><div class="spin"></div>Loading your CRM…</div>`;
  c.scrollTop = st;
  if (keep) { const el = $(`[data-keep="${keep}"]`); if (el) { el.focus(); try { el.setSelectionRange(selS, selE); } catch (e) { } } }
  afterRender();
}
function renderBanner() {
  const b = $("#banner");
  let html = "";
  if (S.mode === "demo") html = `<div class="banner">Preview mode — the server can't be reached, so changes aren't saved.</div>`;
  else if (S.slow) html = `<div class="banner err">Can't reach your saved data yet — what you see may be out of date. It will update by itself once the connection returns.</div>`;
  else if (S.readOnly) html = `<div class="banner">You have view-only access. Ask the owner for edit access to make changes.</div>`;
  b.innerHTML = html;
}
const navOn = key => { const at = S.detail ? (MODULES[S.detail.m]?.activity ? "activities" : S.detail.m) : S.route; return key === at || (key === "leads" && at === "invalidleads"); };
function renderNav() {
  const cnt = m => vis(m).length;
  const item = (key, label, icon, count) => `<a class="${navOn(key) ? "on" : ""}" data-go="${key}">${ic(icon)}<span>${label}</span>${count != null ? `<span class="cnt">${count}</span>` : ""}</a>`;
  const openTasks = vis("tasks").filter(t => t.status !== "Completed").length;
  document.body.classList.toggle("role-marketing", isMarketing());
  const groups = [
    [null, [["home", "Home", "home"]]],
    ["Sales", [["leads", "Leads", "leads", cnt("leads")], ["contacts", "Contacts", "contacts", cnt("contacts")], ["accounts", "Accounts", "accounts", cnt("accounts")], ["deals", "Deals", "deals", cnt("deals")], ["activities", "Activities", "activities", openTasks], ["reminders", "Reminders", "bell", remItems().filter(x => x.status === "Overdue" || (x.status === "Pending" && x.when.slice(0, 10) === todayStr())).length || null]]],
    ["Inventory", [["products", "Products", "products", cnt("products")], ["quotes", "Quotes", "quotes", cnt("quotes")], ["proformas", "Proformas", "proformas", cnt("proformas")], ["invoices", "Invoices", "invoices", cnt("invoices")]]],
    ["Marketing & Support", [["campaigns", "Campaigns", "campaigns", cnt("campaigns")], ["cases", "Cases", "cases", cnt("cases")]]],
    ["Insights & Setup", [["reports", "Reports", "reports"], ["forecasts", "Forecasts", "target"], ["templates", "Templates", "chat"], ["automation", "Automation", "automation"], ["settings", "Settings", "settings"]]],
  ];
  $("#nav").innerHTML = groups.map(([g, items]) => { const ok = items.filter(x => canOpen(x[0])); return ok.length ? (g ? `<div class="grp">${g}</div>` : "") + ok.map(x => item(...x)).join("") : ""; }).join("");
  applyBrand();
  if (!S._remInit && S.mode !== "loading") { S._remInit = 1; setTimeout(checkReminders, 1200); }
  updateNotifBadge();
  if (window.HEX_USER) { const w = $(".who"), key = S.me + "|" + myRole(); if (w.dataset.auth !== key) { w.dataset.auth = key; w.innerHTML = `<button class="whoBtn" data-act="accountMenu" aria-haspopup="menu" aria-expanded="false" title="Account">${avatar(S.me)}<span><b>${esc(S.me)}</b> · ${esc(myRole())}</span>${ic("chevDown", "whoChev")}</button>`; } }
  const sel = $("#meSel"); if (!sel) return;
  const users = S.settings.users || [];
  const want = users.map(u => `<option value="${esc(u)}" ${u === S.me ? "selected" : ""}>${esc(u)} · ${esc(roleOf(u))}</option>`).join("");
  if (sel.dataset.v !== want) { sel.innerHTML = want; sel.dataset.v = want; }
}
function renderPage() {
  if (S.detail && (!canOpen(S.detail.m) || !canViewSub(modSubKey(S.detail.m)))) S.detail = null;
  if (S.route === "invalidleads" && !canSeeInvalid()) S.route = canOpen("leads") ? "leads" : "noaccess";
  if (!canOpen(S.route)) { // a page this role may not open (e.g. typed into the address bar): go to its first allowed page
    S.route = PERM_MODULES.map(x => x[0]).find(canOpen) || "noaccess";
    try { history.replaceState(null, "", "#" + S.route); } catch (e) { }
  }
  if (S.detail) { const r = byId(S.detail.m, S.detail.id); if (r) return renderDetail(S.detail.m, r); S.detail = null; }
  switch (S.route) {
    case "home": return renderHome();
    case "activities": return renderActivities();
    case "reports": return renderReports();
    case "automation": return renderAutomation();
    case "settings": return renderSettings();
    case "templates": return renderTemplates();
    case "forecasts": return renderForecasts();
    case "reminders": return renderReminders();
    case "noaccess": return `<div class="card empty"><b>No modules are open to your role</b>Ask an Admin to give your role access in Settings → Users &amp; Roles.</div>`;
    default: if (MODULES[S.route]) return (!canViewSub(modSubKey(S.route)) && S.route !== "leads") ? `<div class="card empty"><b>Access restricted</b>You don't have View permission for ${esc(MODULES[S.route].label)}.</div>` : renderModule(S.route);
  }
  return renderHome();
}
function go(route, keepDetail) {
  if (["tasks", "meetings", "calls"].includes(route)) { S.actTab = route; route = "activities"; }
  S.route = route; if (!keepDetail) S.detail = null;
  try { if (location.hash !== "#" + route) history.replaceState(null, "", "#" + route); } catch (e) { }
  $("#app").classList.remove("open");
  $("#content").scrollTop = 0; scheduleRender();
}
function openRecord(m, id) {
  if (!canOpen(m) || !canViewSub(modSubKey(m))) { toast(`Your role doesn't have View access to ${MODULES[m]?.label || m}.`, true); return; }
  if (m === "invalidleads" && !canSeeInvalid()) { toast("Invalid Leads are restricted for your role.", true); return; }
  S.detail = { m, id, tab: "overview" };
  S.route = MODULES[m].activity ? "activities" : m;
  try { history.replaceState(null, "", "#" + S.route); } catch (e) { }
  $("#content").scrollTop = 0; scheduleRender();
}

// ---------- toast / menus / modal
let toastT;
function toast(msg, err) {
  const t = $("#toast"); t.className = "toast" + (err ? " err" : ""); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 3200);
}
function showMenu(anchor, items) {
  closeMenu();
  const m = document.createElement("div"); m.className = "menu"; m.id = "menu";
  m.innerHTML = items.map((it, i) => it === "-" ? "<hr>" : `<button data-mi="${i}">${it.icon ? ic(it.icon) : ""}${esc(it.label)}</button>`).join("");
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  const left = Math.min(r.left, window.innerWidth - m.offsetWidth - 10);
  m.style.left = Math.max(8, left) + "px"; m.style.top = (r.bottom + 4) + "px";
  if (r.bottom + m.offsetHeight + 10 > window.innerHeight) m.style.top = Math.max(8, r.top - m.offsetHeight - 4) + "px";
  m.addEventListener("click", e => { const b = e.target.closest("[data-mi]"); if (!b) return; const it = items[+b.dataset.mi]; closeMenu(); it.fn(); });
  setTimeout(() => document.addEventListener("click", () => { if ($("#menu") === m) closeMenu(); }, { once: true }), 0);
}
let acctDone = null;
function closeMenu() { $("#menu")?.remove(); document.querySelectorAll('.whoBtn[aria-expanded="true"], .notifBtn[aria-expanded="true"]').forEach(b => b.setAttribute("aria-expanded", "false")); }
// signed-in account: one menu with who you are, change password and sign out
function accountMenu(anchor, ev) {
  if (acctDone) { const open = $("#menu")?.dataset.for === "account"; acctDone(); if (open) return; } // second click on your name closes it
  if (notifDone) notifDone();
  closeMenu();
  const u = window.HEX_USER || {}; const m = document.createElement("div");
  m.className = "menu acctMenu"; m.id = "menu"; m.dataset.for = "account"; m.setAttribute("role", "menu");
  m.innerHTML = `<div class="acctHead"><div><b>${esc(S.me)}</b>${u.email ? `<span>${esc(u.email)}</span>` : ""}<span class="pill">${esc(myRole())}</span></div></div><hr>
    ${window.HEX_CHANGEPW ? `<button role="menuitem" data-a="pw">${ic("lock")}Change password</button>` : ""}
    <button role="menuitem" class="acctOut" data-a="out">${ic("logout")}Sign out</button>`;
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, window.innerWidth - m.offsetWidth - 10)) + "px"; m.style.top = (r.bottom + 6) + "px";
  anchor.setAttribute("aria-expanded", "true");
  const done = () => { if ($("#menu") === m) closeMenu(); else m.remove(); anchor.setAttribute("aria-expanded", "false"); document.removeEventListener("click", off); document.removeEventListener("keydown", onKey); acctDone = null; };
  acctDone = done;
  const off = e => { if (!m.contains(e.target) && !anchor.contains(e.target)) done(); };
  const onKey = e => { if (e.key === "Escape") { done(); anchor.focus(); } };
  m.addEventListener("click", e => { const b = e.target.closest("[data-a]"); if (!b) return; done(); if (b.dataset.a === "pw") window.HEX_CHANGEPW?.(); else window.HEX_SIGNOUT?.(); });
  document.addEventListener("keydown", onKey);
  setTimeout(() => document.addEventListener("click", off), 0);
  if (ev && ev.detail === 0) m.querySelector("button")?.focus(); // opened with the keyboard
}

let modalState = null;
function openModal(html, cls = "", onClose) {
  const ov = $("#modal"); ov.hidden = false;
  ov.innerHTML = `<div class="ov" data-ovclose="1"><div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div></div>`;
  modalState = { onClose };
  setTimeout(() => { const f = $("#modal input:not([type=checkbox]):not([readonly]), #modal select, #modal textarea"); f?.focus(); }, 30);
}
function closeModal() { const ov = $("#modal"); ov.hidden = true; ov.innerHTML = ""; modalState?.onClose?.(); modalState = null; }
function confirmBox(title, msg, yes, label = "Delete", danger = true) {
  openModal(`<div class="mh"><h2>${esc(title)}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:16px"><p style="margin:0;line-height:1.55">${msg}</p></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn ${danger ? "danger solid" : "pri"}" id="cfYes">${esc(label)}</button></div>`, "sm");
  $("#cfYes").onclick = () => { closeModal(); yes(); };
}

// ---------- list view
function lvState(m) {
  if (!S.lv[m]) S.lv[m] = { view: MODULES[m].views[0][0], q: "", sort: MODULES[m].sort || ["updatedAt", -1], page: 0, sel: new Set(), flt: {} };
  return S.lv[m];
}
// Next Follow-up on Leads also lists leads already converted to contacts (Save with an NFD converts),
// shown as rows that open the contact. Their date is the contact's NFD or its open "Follow up" task.
const FU_VIEWS = new Set(["fuToday", "fuOver", "fuNext"]);
function fuContacts() {
  return vis("contacts").map(c => {
    const tasks = S.data.tasks.filter(t => t.relatedModule === "contacts" && t.relatedId === c.id && /^Follow up: /.test(t.subject || ""));
    const open = tasks.filter(t => t.status !== "Completed").sort((a, b) => String(a.reminder || a.dueDate).localeCompare(String(b.reminder || b.dueDate)))[0];
    if (tasks.length && !open) return null; // follow-up done
    const nfd = c.nfd || (open ? (open.reminder || open.dueDate) : "");
    if (!nfd) return null;
    return { ...c, _m: "contacts", fullName: MODULES.contacts.title(c), nfd: String(nfd), leadStatus: "Converted to Contact" };
  }).filter(Boolean);
}
const usesFuContacts = (m, st) => m === "leads" && (FU_VIEWS.has(st.view) || !!(nfdRange(st.nfd) && nfdRange(st.nfd) !== "none"));
// ---- list search: every word must match some field (name, phone, email, status, follow-up date, owner…);
// "field:value" looks in one field only, e.g. status:engaged  phone:98846  nfd:24/12/2026  owner:radhi  "two words"
const SEARCH_ALIAS = { name: "_title", phone: "phone", mobile: "phone", mob: "phone", email: "email", mail: "email", status: "leadStatus", nfd: "nfd", followup: "nfd", "follow-up": "nfd", fu: "nfd", owner: "owner", source: "leadSource", state: "state", city: "city", ad: "adName", adname: "adName", company: "company", rating: "rating", stage: "stage", created: "leadCreatedAt" };
const SEARCH_TYPES = ["text", "textarea", "email", "phone", "phones", "lookup", "select", "auto", "date", "datetime", "user", "url"];
const _sf = {};
const searchFieldsOf = m => _sf[m] || (_sf[m] = MODULES[m].fields.filter(f => SEARCH_TYPES.includes(f.t) || f.k === "owner"));
const digitsOf = v => String(v || "").replace(/\D/g, "");
function searchText(m, r, f) {
  const v = getVal(m, r, f.k); if (v == null || v === "") return "";
  if (f.t === "date" || f.t === "datetime") {
    const d = String(v).slice(0, 10), [y, mo, da] = d.split("-");
    return [fmtDT(v), fmtDate(d), d, `${da}/${mo}/${y}`, `${da}-${mo}-${y}`, `${da}.${mo}.${y}`, `${+da}/${+mo}/${y}`].join(" ");
  }
  const t = String(plainVal(m, r, f.k));
  return f.t === "phone" || f.t === "phones" ? t + " " + digitsOf(t) : t;
}
function parseSearch(q) {
  const out = [], re = /([a-z][\w-]*):("([^"]*)"|\S+)|"([^"]*)"|(\S+)/gi; let x;
  while ((x = re.exec(q))) {
    if (x[1]) out.push({ key: x[1].toLowerCase(), val: (x[3] ?? x[2]).toLowerCase() });
    else out.push({ key: "", val: (x[4] ?? x[5]).toLowerCase() });
  }
  return out.filter(t => t.val);
}
function fieldForKey(m, key) {
  const k = SEARCH_ALIAS[key] || key;
  if (k === "_title") return "_title";
  const fs = searchFieldsOf(m);
  return (fs.find(f => f.k.toLowerCase() === k.toLowerCase()) || fs.find(f => f.l.toLowerCase().replace(/[^a-z]/g, "").startsWith(key.replace(/[^a-z]/g, ""))) || {}).k || null;
}
function searchMatch(m, r, terms) {
  const cache = {};
  const text = k => cache[k] ?? (cache[k] = (k === "_title" ? MODULES[m].title(r) : searchText(m, r, fieldOf(m, k))).toLowerCase());
  return terms.every(t => {
    const dig = /^[+\d][\d\s()-]{2,}$/.test(t.val) ? digitsOf(t.val) : "";
    const hit = k => { const s = text(k); return s.includes(t.val) || (dig.length >= 3 && s.includes(dig)); };
    if (t.key) { const k = fieldForKey(m, t.key); if (k) return hit(k); }
    return hit("_title") || searchFieldsOf(m).some(f => hit(f.k));
  });
}
function listRows(m, ignoreView, noSort) {
  const st = lvState(m); const M = MODULES[m];
  const viewFn = (M.views.find(v => v[0] === st.view) || M.views[0])[2];
  const q = st.q.trim().toLowerCase();
  const terms = q ? parseSearch(q) : [];
  const flt = Object.entries(st.flt).filter(([, set]) => set.size);
  const dr = dateRange(st.date), dk = dateKeyOf(m);
  const nr = hasNfdFilter(m) ? nfdRange(st.nfd) : null;
  const pool = usesFuContacts(m, st) ? [...vis(m), ...fuContacts()] : vis(m);
  let rows = pool.filter(r => {
    if (!ignoreView && !viewFn(r)) return false;
    for (const [k, set] of flt) if (!set.has(String(r[k] ?? ""))) return false;
    if (dr) { const d = String(r[dk] || r.createdAt || "").slice(0, 10); if (!d || (dr[0] && d < dr[0]) || (dr[1] && d > dr[1])) return false; }
    if (nr) { const d = String(r.nfd || "").slice(0, 10); if (nr === "none") { if (d) return false; } else if (!d || (nr[0] && d < nr[0]) || (nr[1] && d > nr[1])) return false; }
    if (terms.length && !searchMatch(m, r, terms)) return false;
    return true;
  });
  if (noSort) return rows;
  // sort keys are worked out once per row (not per comparison): thousands of leads stay fast
  const [sk, sd] = st.sort;
  const f = fieldOf(m, sk);
  const num = f && ["number", "currency", "percent", "score"].includes(f.t);
  const isDate = (f && ["date", "datetime"].includes(f.t)) || ["createdAt", "updatedAt", "leadCreatedAt"].includes(sk);
  // Next Follow-up (default): today first, then upcoming (nearest first), then overdue (most recent first), then no date
  if (sk === "nfd" && sd < 0) {
    const t = todayStr();
    const grp = d => !d ? 3 : d.slice(0, 10) === t ? 0 : d.slice(0, 10) > t ? 1 : 2;
    const keyed = rows.map(r => { const d = String(r.nfd || ""); return [grp(d), d, r]; });
    keyed.sort((a, b) => a[0] - b[0] || (a[0] === 2 ? (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0) : (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)));
    return keyed.map(x => x[2]);
  }
  if (isDate) {
    const keyed = rows.map(r => [String(getVal(m, r, sk) || r[sk] || ""), r]);
    keyed.sort((a, b) => (!a[0] ? 1 : 0) - (!b[0] ? 1 : 0) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) * sd);
    return keyed.map(x => x[1]);
  }
  const keyed = rows.map(r => { const v = plainVal(m, r, sk); return [num ? Number(v) || 0 : String(v ?? ""), r]; });
  keyed.sort(num ? (a, b) => (a[0] - b[0]) * sd : (a, b) => SORT_COLLATOR.compare(a[0], b[0]) * sd);
  return keyed.map(x => x[1]);
}
const SORT_COLLATOR = new Intl.Collator(undefined, { numeric: true });
const colLabel = (m, k) => k === "leadCreatedAt" ? "Created Date" : k === "_title" ? (MODULES[m].fields[0].k === "firstName" ? `${MODULES[m].one} Name` : MODULES[m].fields[0].l) : (fieldOf(m, k)?.l || k);

function renderModule(m) {
  if (m === "deals" && S.dealMode === "kanban") return renderDealsKanban();
  if (m === "leads" && S.leadMode === "board" && !isMarketing()) return renderLeadsBoard();
  return `${moduleHeader(m)}${renderListBody(m)}`;
}
// the list's saved views as a drop-down with counts (S.viewOpen = the module whose list is open)
function viewPicker(m) {
  const M = MODULES[m], st = lvState(m);
  const cur = M.views.find(v => v[0] === st.view) || M.views[0];
  const open = S.viewOpen === m;
  let list = "";
  if (open) {
    const rows = vis(m);
    list = `<div class="fpop vpop" role="listbox" aria-label="List view">${M.views.map(([k, l, fn]) => {
      const n = (m === "leads" && FU_VIEWS.has(k) ? [...rows, ...fuContacts()] : rows).filter(fn).length;
      return `<button class="vopt ${k === cur[0] ? "on" : ""}" role="option" aria-selected="${k === cur[0]}" data-act="pickView" data-m="${m}" data-v="${k}"><span class="vck">${k === cur[0] ? ic("check") : ""}</span><span class="vl">${esc(l)}</span><span class="n">${n}</span></button>`;
    }).join("")}</div><div class="fscrim" data-act="viewOpen" data-m=""></div>`;
  }
  return `<div class="fdrop vdrop"><button class="viewBtn" data-act="viewOpen" data-m="${m}" aria-haspopup="listbox" aria-expanded="${open}">${ic("list")}<span>${esc(cur[1])}</span>${ic("chevDown", "vchev")}</button>${list}</div>`;
}
function moduleHeader(m, extra = "") {
  const M = MODULES[m], st = lvState(m);
  const tabs = MARKETING_ROUTES.includes(m) && canSeeInvalid() ? `<div class="seg leadTabs"><button class="${m === "leads" ? "on" : ""}" data-go="leads">Leads <span class="cnt">${vis("leads").length}</span></button><button class="${m === "invalidleads" ? "on" : ""}" data-go="invalidleads">Invalid Leads <span class="cnt">${vis("invalidleads").filter(r => !r.leadId && r.status !== "Assigned").length}</span></button></div>` : "";
  return `<div class="ph">${tabs}
    ${viewPicker(m)}
    ${extra}<span class="sp"></span>
    ${m === "leads" && !isMarketing() ? `<div class="seg"><button class="${S.leadMode !== "board" ? "on" : ""}" data-act="leadMode" data-v="list">${ic("list")}List</button><button class="${S.leadMode === "board" ? "on" : ""}" data-act="leadMode" data-v="board">${ic("kanban")}Board</button></div>` : ""}
    ${m === "deals" ? `<div class="seg"><button class="${S.dealMode === "kanban" ? "on" : ""}" data-act="dealMode" data-v="kanban">${ic("kanban")}Kanban</button><button class="${S.dealMode === "list" ? "on" : ""}" data-act="dealMode" data-v="list">${ic("list")}List</button></div>` : ""}
    ${m === "invalidleads" && canAssignInvalid() ? `<button class="btn pri" data-act="bulkAssignInvalid">${ic("contacts")}Bulk assign${lvState(m).sel.size ? ` (${lvState(m).sel.size})` : ""}</button>` : ""}
    ${canImportMod(m) || canExportMod(m) ? `<button class="btn" data-act="bulkMenu" data-m="${m}">${ic("upload")}Import / Export ▾</button>` : ""}
    ${m === "leads" && canAutoAssign() ? `<button class="btn" data-act="autoAssign">${ic("automation")}Auto-assign</button>` : ""}
    <button class="btn" data-act="moduleMenu" data-m="${m}" aria-label="More actions">${ic("more")}</button>
    ${canCreate(m) && !noCreate(m) ? `<button class="btn pri" data-act="create" data-m="${m}">${ic("plus")}Create ${esc(M.one)}</button>` : ""}
  </div>`;
}
// ---- date filter: on the lead's own created time where the module has one, else the record's created date
const DATE_PRESETS = [["", "Any time"], ["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"], ["lastmonth", "Last month"], ["custom", "Custom range"]];
const dateKeyOf = m => (fieldOf(m, "leadCreatedAt") ? "leadCreatedAt" : "createdAt");
const dateLabelOf = () => "Created Date";
function dateRange(d) { // → [from, to] as YYYY-MM-DD ("" = open end), or null for any time
  if (!d || !d.p) return null;
  const t = todayStr(), first = t.slice(0, 8) + "01";
  switch (d.p) {
    case "today": return [t, t];
    case "yesterday": { const y = addDays(t, -1); return [y, y]; }
    case "7d": return [addDays(t, -6), t];
    case "30d": return [addDays(t, -29), t];
    case "month": return [first, t];
    case "lastmonth": { const end = addDays(first, -1); return [end.slice(0, 8) + "01", end]; }
    case "custom": return d.from || d.to ? [d.from || "", d.to || ""] : null;
  }
  return null;
}
// ---- Next Follow-up (NFD) filter on leads: looks forward from today as well as back
const NFD_PRESETS = [["", "Any time"], ["overdue", "Overdue"], ["today", "Today"], ["tomorrow", "Tomorrow"], ["next7", "Next 7 days"], ["next30", "Next 30 days"], ["month", "This month"], ["none", "No follow-up"], ["custom", "Custom range"]];
const hasNfdFilter = m => m === "leads";
function nfdRange(d) { // → [from, to] as YYYY-MM-DD, "none", or null for any time
  if (!d || !d.p) return null;
  const t = todayStr(), first = t.slice(0, 8) + "01";
  switch (d.p) {
    case "overdue": return ["", addDays(t, -1)];
    case "today": return [t, t];
    case "tomorrow": { const n = addDays(t, 1); return [n, n]; }
    case "next7": return [t, addDays(t, 6)];
    case "next30": return [t, addDays(t, 29)];
    case "month": { const nx = addDays(first, 32); return [first, addDays(nx.slice(0, 8) + "01", -1)]; }
    case "none": return "none";
    case "custom": return d.from || d.to ? [d.from || "", d.to || ""] : null;
  }
  return null;
}
function nfdText(d) {
  const r = nfdRange(d); if (!r) return "";
  if (d.p !== "custom") return NFD_PRESETS.find(x => x[0] === d.p)[1];
  return r[0] && r[1] ? `${fmtDate(r[0])} – ${fmtDate(r[1])}` : r[0] ? `From ${fmtDate(r[0])}` : `Until ${fmtDate(r[1])}`;
}
function dateText(d) {
  const r = dateRange(d); if (!r) return "";
  if (d.p !== "custom") return DATE_PRESETS.find(x => x[0] === d.p)[1];
  return r[0] && r[1] ? `${fmtDate(r[0])} – ${fmtDate(r[1])}` : r[0] ? `From ${fmtDate(r[0])}` : `Until ${fmtDate(r[1])}`;
}
// filters as a row of drop-downs above the list (st.openFlt = the one that is open)
function renderFilters(m) {
  const M = MODULES[m], st = lvState(m);
  const base = listRowsNoFilter(m);
  const drop = (k, label, n, body, on = n > 0) => `<div class="fdrop"><button class="fbtn ${on ? "on" : ""}" data-act="fltOpen" data-m="${m}" data-k="${k}" aria-expanded="${st.openFlt === k}">${label}${n ? ` <span class="pill blue">${n}</span>` : ""}<span class="car">▾</span></button>${st.openFlt === k ? `<div class="fpop">${body}</div>` : ""}</div>`;
  const dt = dateText(st.date);
  const dateBody = DATE_PRESETS.map(([v, l]) => `<button class="dopt ${(st.date?.p || "") === v ? "on" : ""}" data-act="fltDate" data-m="${m}" data-v="${v}">${l}</button>`).join("")
    + (st.date?.p === "custom" ? `<div class="drng"><label>From<input type="date" value="${esc(st.date.from || "")}" data-change="fltDateFrom" data-m="${m}"></label><label>To<input type="date" value="${esc(st.date.to || "")}" data-change="fltDateTo" data-m="${m}"></label></div>` : "");
  const groups = M.filters.map(k => {
    const f = fieldOf(m, k); const counts = {};
    base.forEach(r => { const v = String(r[k] ?? ""); counts[v] = (counts[v] || 0) + 1; });
    const opts = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 50);
    const set = st.flt[k] || new Set();
    return drop(k, esc(f.l), set.size, opts.map(v => `<label><input type="checkbox" data-change="flt" data-m="${m}" data-k="${k}" value="${esc(v)}" ${set.has(v) ? "checked" : ""}>${v === "" ? "<i class='muted'>None</i>" : esc(f.t === "lookup" ? lookupName(f.lk, v) || v : v)}<span class="n">${counts[v]}</span></label>`).join("") || `<div class="muted">Nothing to filter</div>`);
  }).join("");
  let nfdDrop = "";
  if (hasNfdFilter(m)) {
    const nt = nfdText(st.nfd);
    // count beside each option (current view, search and other filters), worked out only while the menu is open
    const nfdCount = {};
    if (st.openFlt === "_nfd") { const keep = st.nfd; NFD_PRESETS.forEach(([v]) => { if (v && v !== "custom") { st.nfd = { p: v }; nfdCount[v] = listRows(m, false, true).length; } }); st.nfd = keep; }
    const nfdBody = NFD_PRESETS.map(([v, l]) => `<button class="dopt ${(st.nfd?.p || "") === v ? "on" : ""}" data-act="fltNfd" data-m="${m}" data-v="${v}" style="display:flex;align-items:center;gap:12px"><span style="flex:1">${l}</span>${v in nfdCount ? `<span class="muted" style="font-size:12px;font-variant-numeric:tabular-nums">${nfdCount[v]}</span>` : ""}</button>`).join("")
      + (st.nfd?.p === "custom" ? `<div class="drng"><label>From<input type="date" value="${esc(st.nfd.from || "")}" data-change="fltNfdFrom" data-m="${m}"></label><label>To<input type="date" value="${esc(st.nfd.to || "")}" data-change="fltNfdTo" data-m="${m}"></label></div>` : "");
    nfdDrop = drop("_nfd", `${ic("cal")}${esc(nt ? `Next Follow-up: ${nt}` : "Next Follow-up")}`, 0, nfdBody, !!nt);
  }
  const any = Object.values(st.flt).some(s => s.size) || !!dateRange(st.date) || !!(hasNfdFilter(m) && nfdRange(st.nfd));
  return `<div class="fbar">${drop("_date", `${ic("cal")}${esc(dt ? `${dateLabelOf(m)}: ${dt}` : dateLabelOf(m))}`, 0, dateBody, !!dt)}${nfdDrop}${groups}${any ? `<button class="fbtn clr" data-act="clearFlt" data-m="${m}">Clear filters</button>` : ""}</div>${st.openFlt ? `<div class="fscrim" data-act="fltOpen" data-m="${m}" data-k=""></div>` : ""}`;
}
function listRowsNoFilter(m) { const st = lvState(m); const save = st.flt; st.flt = {}; const q = st.q; st.q = ""; const r = listRows(m, false, true); st.flt = save; st.q = q; return r; }

function renderListBody(m) {
  const M = MODULES[m], st = lvState(m);
  const rows = listRows(m); const PER = 25;
  const pages = Math.max(1, Math.ceil(rows.length / PER)); if (st.page >= pages) st.page = pages - 1;
  const pageRows = rows.slice(st.page * PER, st.page * PER + PER);
  [...st.sel].forEach(id => { if (!byId(m, id)) st.sel.delete(id); });
  const allSel = pageRows.some(r => !r._m) && pageRows.every(r => r._m || st.sel.has(r.id));
  const th = M.cols.map(k => { const f = fieldOf(m, k); const n = f && ["currency", "number", "percent", "score"].includes(f.t); const on = st.sort[0] === k; return `<th class="${n ? "num" : ""}" data-act="sort" data-m="${m}" data-k="${k}">${esc(colLabel(m, k))} ${on ? (st.sort[1] > 0 ? "▲" : "▼") : ""}</th>`; }).join("");
  const nameCol = M.cols.includes("_title") ? "_title" : M.cols[0];
  const body = pageRows.map(r => `<tr class="${st.sel.has(r.id) ? "sel" : ""}" data-row="${r._m || m}:${r.id}"><td class="cb">${r._m ? "" : `<input type="checkbox" data-change="selRow" data-m="${m}" data-id="${r.id}" ${st.sel.has(r.id) ? "checked" : ""} aria-label="Select">`}</td>${M.cols.map(k => { const f = fieldOf(m, k); const n = f && ["currency", "number", "percent"].includes(f.t); return `<td class="${n ? "num" : ""}">${k === nameCol ? `<div class="nameCell">${cellVal(m, r, k)}${rowActs(m, r)}</div>` : cellVal(m, r, k)}</td>`; }).join("")}</tr>`).join("");
  const mass = st.sel.size ? `<div class="massbar">${st.sel.size} selected <span style="flex:1"></span>
      ${m === "invalidleads" ? (canAssignInvalid() ? `<button class="btn sm pri" data-act="assignInvalid">${ic("contacts")}Assign to user</button>` : "") : (canEdit(m, null) ? `<button class="btn sm" data-act="massUpdate" data-m="${m}">${ic("edit")}Mass update</button>
      <button class="btn sm" data-act="massOwner" data-m="${m}">Change owner</button>` : "")}
      ${canExportMod(m) ? `<button class="btn sm" data-act="exportCsv" data-m="${m}" data-sel="1">${ic("download")}Export to Excel</button>` : ""}
      ${canDelete(m) ? `<button class="btn sm danger" data-act="massDelete" data-m="${m}">${ic("trash")}Delete</button>` : ""}
      <button class="btn sm ghost" data-act="clearSel" data-m="${m}">Clear</button></div>` : "";
  return `<div class="lv"><div class="card">
    <div class="lvBar"><input class="q" placeholder="Search name, phone, email, status, follow-up date…" title="Every word must match. Search one field with field:value, e.g. status:engaged · phone:98846 · nfd:24/12/2026 · owner:radhi · email:gmail" value="${esc(st.q)}" data-input="lvq" data-m="${m}" data-keep="lvq-${m}">
      ${renderFilters(m)}
      <span class="meta">${rows.length} record${rows.length === 1 ? "" : "s"}</span></div>
    ${mass}
    ${rows.length ? `<div class="tblWrap"><table class="t"><thead><tr><th class="cb nos"><input type="checkbox" data-change="selAll" data-m="${m}" ${allSel ? "checked" : ""} aria-label="Select all"></th>${th}</tr></thead><tbody>${body}</tbody></table></div>
    <div class="pager">${st.page * PER + 1}–${Math.min(rows.length, (st.page + 1) * PER)} of ${rows.length}
      <button class="iconBtn" data-act="page" data-m="${m}" data-d="-1" ${st.page ? "" : "disabled"} aria-label="Previous page">${ic("left")}</button>
      <button class="iconBtn" data-act="page" data-m="${m}" data-d="1" ${st.page < pages - 1 ? "" : "disabled"} aria-label="Next page">${ic("right")}</button></div>`
      : `<div class="empty"><b>No ${esc(M.label.toLowerCase())} found</b>${vis(m).length ? "Try another view, search or filter." : `Create your first ${esc(M.one.toLowerCase())} or import them in bulk from Excel.`}<div style="margin-top:14px;display:flex;gap:8px;justify-content:center">${canCreate(m) && !noCreate(m) ? `<button class="btn pri" data-act="create" data-m="${m}">${ic("plus")}Create ${esc(M.one)}</button>` : ""}${S.data[m].length || DOC_MODS.includes(m) || noCreate(m) || !canImportMod(m) ? "" : `<button class="btn" data-act="importCsv" data-m="${m}">${ic("upload")}Import from Excel</button>`}</div></div>`}
  </div></div>`;
}

// ---------- deals kanban
function renderDealsKanban() {
  const st = lvState("deals");
  const pid = pipeById(S.pipe).id;
  const rows = listRows("deals").filter(r => pipeIdOf(r) === pid);
  const cols = stagesFor(pid).map(([name, prob, color]) => {
    const ds = rows.filter(r => r.stage === name);
    const sum = ds.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    return `<div class="kcol" data-drop="${esc(name)}"><div class="kh" style="--c:${color}"><b>${esc(name)}</b><small>${money(sum, 1)} · ${ds.length} deal${ds.length === 1 ? "" : "s"} · ${prob}%</small></div>
      <div class="kbody">${ds.map(r => `<div class="kc" draggable="true" data-drag="${r.id}" data-open="deals:${r.id}">
        <div class="nm">${esc(r.name)}</div>
        <div class="ln"><span>${esc(lookupName("accounts", r.accountId) || "—")}</span></div>
        <div class="ln"><span class="amt">${money(r.amount)}</span><span class="${isOpenDeal(r) && r.closingDate < todayStr() ? "over" : ""}">${esc(fmtDate(r.closingDate))}</span></div>
        <div class="ln"><span>${ownerChip(r.owner)}</span></div></div>`).join("")}</div></div>`;
  }).join("");
  const pipeSel = pipelines().length > 1 ? `<select class="viewSel" data-change="setPipe" aria-label="Pipeline">${pipelines().map(p => `<option value="${esc(p.id)}" ${p.id === pid ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>` : "";
  return `${moduleHeader("deals", `${pipeSel}<input class="q viewSel" style="font-weight:400;min-width:220px" placeholder="Search deals…" value="${esc(st.q)}" data-input="lvq" data-m="deals" data-keep="kbq">`)}
    <div class="kb" data-board="deals:stage">${cols}</div><p class="hint">Drag a card to another column to change its stage.</p>`;
}

// ---------- detail view
const REL_KEY = { leads: "leadId", proformas: "proformaId", accounts: "accountId", contacts: "contactId", deals: "dealId", campaigns: "campaignId", quotes: "quoteId", products: "productId" };
function relRows(child, pm, id) {
  if (child === "activities") {
    let ids = new Set([id]);
    const keys = [[pm, id]];
    if (pm === "accounts") { S.data.deals.filter(d => d.accountId === id).forEach(d => keys.push(["deals", d.id])); S.data.contacts.filter(c => c.accountId === id).forEach(c => keys.push(["contacts", c.id])); }
    if (pm === "contacts") S.data.deals.filter(d => d.contactId === id).forEach(d => keys.push(["deals", d.id]));
    const match = r => keys.some(([km, kid]) => r.relatedModule === km && r.relatedId === kid);
    return [...vis("tasks").filter(match).map(r => ["tasks", r]), ...vis("meetings").filter(match).map(r => ["meetings", r]), ...vis("calls").filter(match).map(r => ["calls", r])];
  }
  if (child === "notes") return S.data.notes.filter(n => n.module === pm && n.recordId === id).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (child === "attachments") return S.data.attachments.filter(a => a.module === pm && a.recordId === id).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (child === "payments") return (byId(pm, id)?.payments || []);
  if (child === "quotes" && pm === "products") return vis("quotes").filter(q => (q.items || []).some(it => it.productId === id));
  const key = REL_KEY[pm]; if (!key) return [];
  return vis(child).filter(r => r[key] === id);
}
function actDate(m, r) { return m === "tasks" ? r.dueDate : m === "meetings" ? r.start : r.callStart; }
function renderRelated(pm, rec, child) {
  const id = rec.id;
  if (child === "attachments") return renderAttachments(pm, rec);
  if (child === "payments") return renderPayments(rec);
  if (child === "notes") {
    const notes = relRows("notes", pm, id);
    return `<div class="card sec" id="rel-notes"><div class="cardH"><h3>Notes</h3><span class="pill">${notes.length}</span></div><div class="cardB">
      <div class="noteBox"><textarea id="noteText" placeholder="Add a note…" data-keep="note" data-note="${pm}:${id}">${esc(noteDraft(pm, id))}</textarea>${leadEditable(pm, rec) ? "" : `<button class="btn pri" data-act="addNote" data-m="${pm}" data-id="${id}">Save</button>`}</div>
      ${notes.map(n => `<div class="note"><div class="h">${avatar(n.by)}<b style="color:var(--ink)">${esc(n.by || "—")}</b><span title="${esc(fmtAgo(n.at))}">${esc(fmtDT(n.at))}</span><span class="sp"></span>${(() => { const ok = canEditCallNote(pm, rec, n); return `<button class="iconBtn" data-act="editNote" data-id="${n.id}" ${ok ? "" : "disabled"} title="${esc(ok ? "Edit note (available for 24h after a call)" : noteEditDisabledReason(pm, rec, n))}" aria-label="Edit note">${ic("edit")}</button>`; })()}${n.editedAt ? `<span class="noteEdited">(edited ${esc(fmtAgo(n.editedAt))})</span>` : ""}${isAdmin() ? `<button class="iconBtn" data-act="delNote" data-id="${n.id}" aria-label="Delete note">${ic("trash")}</button>` : ""}</div><div style="margin:6px 0 0 36px;white-space:pre-wrap">${esc(n.text)}</div></div>`).join("") || `<div class="muted" style="padding:6px 0">No notes yet.</div>`}
    </div></div>`;
  }
  if (child === "activities") {
    const rows = relRows("activities", pm, id).sort((a, b) => String(actDate(b[0], b[1])).localeCompare(String(actDate(a[0], a[1]))));
    const canAdd = ACT_MODS.includes(pm);
    return `<div class="card sec" id="rel-activities"><div class="cardH"><h3>Activities</h3><span class="pill">${rows.length}</span><span class="sp"></span>
      ${canAdd ? `${canCreate("tasks") ? `<button class="btn sm" data-act="relNew" data-child="tasks" data-pm="${pm}" data-id="${id}">${ic("plus")}Task</button>` : ""}${canCreate("meetings") ? `<button class="btn sm" data-act="relNew" data-child="meetings" data-pm="${pm}" data-id="${id}">${ic("plus")}Meeting</button>` : ""}${canCreate("calls") ? `<button class="btn sm" data-act="relNew" data-child="calls" data-pm="${pm}" data-id="${id}">${ic("plus")}Call</button>` : ""}` : ""}</div>
      ${rows.length ? `<div class="tblWrap"><table class="t"><thead><tr><th class="nos">Type</th><th class="nos">Subject</th><th class="nos">Date</th><th class="nos">Status</th><th class="nos">Related to</th><th class="nos">Owner</th></tr></thead><tbody>
      ${rows.map(([m, r]) => `<tr><td>${pill(MODULES[m].one)}</td><td>${showVal(m, r, "_title")}</td><td>${esc(m === "tasks" ? fmtDate(r.dueDate) : fmtDT(actDate(m, r)))}</td><td>${m === "tasks" ? pill(r.status) : m === "calls" ? pill(r.callType) : (String(r.start).slice(0, 10) < todayStr() ? pill("Completed") : pill("Planned"))}</td><td>${showVal(m, r, "related")}</td><td>${ownerChip(r.owner)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="cardB muted">No activities yet.</div>`}</div>`;
  }
  const rows = relRows(child, pm, id);
  const CM = MODULES[child];
  const key = REL_KEY[pm];
  const cols = CM.cols.filter(k => k !== key).slice(0, 5);
  const canNew = !!key && !(child === "quotes" && pm === "products") && canCreate(child);
  return `<div class="card sec" id="rel-${child}"><div class="cardH"><h3>${esc(CM.label)}</h3><span class="pill">${rows.length}</span><span class="sp"></span>
    ${canNew ? `<button class="btn sm" data-act="relNew" data-child="${child}" data-pm="${pm}" data-id="${id}">${ic("plus")}New ${esc(CM.one)}</button>` : ""}</div>
    ${rows.length ? `<div class="tblWrap"><table class="t"><thead><tr>${cols.map(k => `<th class="nos">${esc(colLabel(child, k))}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr data-row="${child}:${r.id}">${cols.map(k => `<td>${showVal(child, r, k)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<div class="cardB muted">No ${esc(CM.label.toLowerCase())} yet.</div>`}</div>`;
}
function sectionsOf(m) {
  const out = []; let cur = null;
  for (const f of MODULES[m].fields) { if (f.sec || !cur) { cur = { name: f.sec || "Information", fields: [] }; out.push(cur); } cur.fields.push(f); }
  return out;
}
function renderDetail(m, r) {
  const M = MODULES[m]; const d = S.detail; const tab = d.tab || "overview";
  const REL_LABEL = { activities: "Activities", notes: "Notes", attachments: "Attachments", payments: "Payments" };
  const relNav = [...M.related.map(c => [c, REL_LABEL[c] || MODULES[c].label, relRows(c, m, r.id).length])];
  let acts = canEdit(m, r) ? `<button class="btn" data-act="edit" data-m="${m}" data-id="${r.id}">${ic("edit")}Edit</button>` : "";
  if (m === "invalidleads" && r.leadId) acts = `<button class="btn pri" data-act="openMovedLead" data-id="${r.id}">${ic("leads")}Open in Leads</button>` + acts;
  else if (m === "invalidleads" && canAssignInvalid()) acts = `<button class="btn pri" data-act="assignInvalid" data-id="${r.id}">${ic("contacts")}Assign to user</button>` + acts;
  if (DOC_MODS.includes(m)) acts = `<button class="btn" data-act="docPreview" data-m="${m}" data-id="${r.id}">${ic("eye")}Preview & PDF</button>` + acts;
  if (m === "quotes" && canCreate("invoices")) acts = `<button class="btn" data-act="quoteToInvoice" data-id="${r.id}">${ic("convert")}Convert to Invoice</button>` + acts;
  if (m === "proformas" && !["Converted", "Cancelled"].includes(r.status) && canCreate("invoices")) acts = `<button class="btn" data-act="proformaToInvoice" data-id="${r.id}">${ic("convert")}Convert to Invoice</button>` + acts;
  if (m === "leads" && canCreate("proformas")) acts = `<button class="btn" data-act="newProforma" data-id="${r.id}">${ic("proformas")}Proforma</button>` + acts;
  if (m === "invoices" && !["Paid", "Cancelled"].includes(invStatus(r)) && (canCreateSub("invoices.payments") || canEditSub("invoices.payments"))) acts = `<button class="btn" data-act="recordPayment" data-id="${r.id}">${ic("rupee")}Record Payment</button>` + acts;
  if (m === "tasks" && r.status !== "Completed" && canEdit("tasks", r)) acts = `<button class="btn pri" data-act="completeTask" data-id="${r.id}">${ic("check")}Mark Complete</button>` + acts;
  if (m === "deals" && isOpenDeal(r) && canEdit("deals", r)) acts = `<button class="btn" data-act="dealOutcome" data-id="${r.id}">Close deal</button>` + acts;
  acts = DOC_MODS.includes(m) ? `<span class="split"><button class="btn wa" data-act="waDoc" data-m="${m}" data-id="${r.id}">${ic("whatsapp")}Send on WhatsApp</button><button class="btn wa" data-act="sendMenu" data-m="${m}" data-id="${r.id}" aria-label="More ways to send">▾</button></span>` + acts
    : `<button class="btn pri" data-act="sendMenu" data-m="${m}" data-id="${r.id}">${ic("send")}Send ▾</button>` + acts;
  acts += `<button class="iconBtn" data-act="recMenu" data-m="${m}" data-id="${r.id}" aria-label="More actions">${ic("more")}</button>`;

  let stageBar = "";
  if (m === "deals") {
    const OS = openStagesFor(r.pipelineId);
    const idx = OS.indexOf(r.stage);
    const won = r.stage === "Closed Won", lost = String(r.stage).startsWith("Closed Lost");
    const dis = canEdit("deals", r) ? "" : "disabled";
    stageBar = `<div class="stages">${OS.map((s, i) => `<button ${dis} data-act="setStage" data-id="${r.id}" data-v="${esc(s)}" class="${won ? "done" : lost ? "" : i < idx ? "done" : i === idx ? "cur" : ""}" title="${esc(s)}">${esc(s)}</button>`).join("")}
      <button ${dis} data-act="setStage" data-id="${r.id}" data-v="Closed Won" class="${won ? "won" : ""}">Closed Won</button><button ${dis} data-act="dealOutcome" data-id="${r.id}" class="${lost ? "lost" : ""}">${lost ? esc(r.stage) : "Closed Lost"}</button></div>`;
  }
  if (PATHS[m]) stageBar = pathBar(m, r);
  const secs = sectionsOf(m).map(s => {
    if (s.fields[0].t === "items") return renderItemsView(m, r);
    return `<div class="card sec"><div class="cardH"><h3>${esc(s.name)}</h3></div><div class="fields">${s.fields.map(f => fieldView(m, r, f)).join("")}</div></div>`;
  }).join("");
  const sys = `<div class="card sec"><div class="cardH"><h3>System Information</h3></div><div class="fields">
      <div class="fld"><div class="k">Created</div><div class="v">${esc(fmtDT(r.createdAt))}</div></div>
      <div class="fld"><div class="k">Last modified</div><div class="v">${esc(fmtDT(r.updatedAt))}</div></div></div></div>`;
  // notes sit right under the main information card for people records
  const notesUp = NOTES_UP.includes(m) && M.related.includes("notes");
  const secHtml = sectionsOf(m).map((s, i) => (leadEditable(m, r) && s.fields[0].t !== "items" ? leadInfoCard(r, s, m) : s.fields[0].t === "items" ? renderItemsView(m, r) : `<div class="card sec"><div class="cardH"><h3>${esc(s.name)}</h3></div><div class="fields">${s.fields.map(f => fieldView(m, r, f)).join("")}</div></div>`) + (notesUp && i === 0 ? renderRelated(m, r, "notes") : "")).join("");
  const overview = `${notesUp ? secHtml : secs}${sys}${M.related.filter(c => !(notesUp && c === "notes")).map(c => renderRelated(m, r, c)).join("")}${leadEditable(m, r) ? leadSaveBar(r, m) : ""}`;
  const timeline = renderTimeline(m, r);
  return `<div class="crumb"><a data-go="${M.activity ? "activities" : m}">${esc(M.label)}</a> › ${esc(M.title(r))}</div>
    <div class="card"><div class="dh">${avatar(M.title(r), "big")}<div><h1>${esc(M.title(r))}</h1><div class="sub">${esc(M.sub(r))}</div><div style="margin-top:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">${ownerChip(r.owner)}${SCORE_MODULES.includes(m) && (S.settings.scoring || []).some(x => x.module === m) ? scoreChip(scoreOf(m, r)) : ""}${m === "invoices" ? pill(invStatus(r)) : ""}</div></div><div class="acts">${acts}</div></div>
    ${stageBar}
    <div class="tabs"><button class="${tab === "overview" ? "on" : ""}" data-act="dtab" data-v="overview">Overview</button><button class="${tab === "timeline" ? "on" : ""}" data-act="dtab" data-v="timeline">Timeline</button></div></div>
    <div class="dgrid"><div class="card rnav"><div class="ttl">Related list</div>${relNav.map(([c, l, n]) => `<a data-act="jump" data-v="rel-${c}">${esc(l)}<span class="n">${n}</span></a>`).join("")}</div>
    <div>${tab === "overview" ? overview : timeline}</div></div>`;
}
function fieldView(m, r, f) {
  if (f.showIf && !f.showIf(r)) return "";
  const editable = !f.ro && !f.once && f.t !== "auto" && !S.readOnly && canEdit(m, r);
  let v;
  if (f.t === "textarea") v = r[f.k] ? esc(r[f.k]) : `<span class="muted">—</span>`;
  else v = showVal(m, r, f.k);
  if (f.t === "counter") v = `<span class="ctr">${showVal(m, r, f.k) .replace('<span class="muted">—</span>', "<b>0</b>")}${canEdit(m, r) ? `<button class="btn sm" data-act="bump" data-m="${m}" data-id="${r.id}" data-k="${f.k}" title="Add one call attempt">${ic("phonePlus")}+1 attempt</button>` : ""}</span>`;
  if (f.t === "counter") return `<div class="fld"><div class="k">${esc(f.l)}</div><div class="v">${v}</div></div>`;
  return `<div class="fld ${f.w ? "w" : ""}"><div class="k">${esc(f.l)}</div><div class="v ${editable ? "ed" : ""}" ${editable ? `data-ie="${f.k}" data-m="${m}" data-id="${r.id}"` : ""}>${v}</div></div>`;
}
function renderTimeline(m, r) {
  const ev = [...(r.timeline || []).map(t => ({ at: t.at, by: t.by, msg: t.msg }))];
  relRows("notes", m, r.id).forEach(n => ev.push({ at: n.at, by: n.by, msg: `Added a note: “${n.text.slice(0, 120)}${n.text.length > 120 ? "…" : ""}”` }));
  if (MODULES[m].related.includes("activities")) relRows("activities", m, r.id).forEach(([am, a]) => ev.push({ at: a.createdAt, by: a.owner, msg: `${MODULES[am].one} added: ${MODULES[am].title(a)}` }));
  ev.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return `<div class="card"><div class="cardH"><h3>History</h3><span class="pill">${ev.length}</span></div><div class="tl">${ev.map(e => `<div class="tli"><span class="b"></span><div>${esc(e.msg)}<small>${esc(e.by || "")} · ${esc(fmtDT(e.at))}</small></div></div>`).join("") || `<div class="muted">No history yet.</div>`}</div></div>`;
}

// ---------- form inputs
function optionsFor(lk, cur) {
  const rows = [...S.data[lk]].sort((a, b) => MODULES[lk].title(a).localeCompare(MODULES[lk].title(b)));
  return `<option value="">— None —</option>` + rows.map(r => `<option value="${r.id}" ${r.id === cur ? "selected" : ""}>${esc(MODULES[lk].title(r))}${lk === "contacts" && r.accountId ? " · " + esc(lookupName("accounts", r.accountId)) : ""}</option>`).join("");
}
function inputFor(f, v, extra = "", rec = {}) {
  const a = `data-k="${f.k}" id="f_${f.k}" ${extra}`;
  switch (f.t) {
    case "stage": return `<select ${a}>${stagesFor(pipeIdOf(rec)).map(([o]) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
    case "pipeline": return `<select ${a}>${pipelines().map(p => `<option value="${esc(p.id)}" ${p.id === pipeIdOf(rec) ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>`;
    case "textarea": return `<textarea ${a}>${esc(v)}</textarea>`;
    case "select": return `<select ${a}><option value="">— None —</option>${f.o.map(o => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
    case "owner": if (!isManagerUp()) return `<select ${a}>${[...new Set([v || S.me, S.me])].map(u => `<option ${u === (v || S.me) ? "selected" : ""}>${esc(u)}</option>`).join("")}</select>`; return `<select ${a}>${rec.__autoOk ? `<option value="${AUTO_OWNER}" ${v === AUTO_OWNER ? "selected" : ""}>⚡ Auto-assign (${esc(assignCfg(rec.__autoOk).mode === "rules" ? "rules + round robin" : "round robin")})</option>` : ""}${(S.settings.users || []).map(u => `<option ${u === v ? "selected" : ""}>${esc(u)}</option>`).join("")}</select>`;
    case "lookup": return `<select ${a}>${optionsFor(f.lk, v)}</select>`;
    case "bool": return `<div class="chk"><input type="checkbox" ${a} ${v ? "checked" : ""}><span>Yes</span></div>`;
    case "number": case "currency": case "percent": case "counter": return `<input type="number" step="any" ${f.t === "counter" ? 'min="0"' : ""} ${a} value="${esc(v ?? "")}">`;
    case "phones": { const list = (Array.isArray(v) ? v : []).concat([""]).slice(0, Math.max(1, (Array.isArray(v) ? v.length : 0) + 1)); return `<div class="phones" ${a}>${list.map(p => `<div class="phRow"><input type="tel" placeholder="+91 98765 43210" value="${esc(p)}"><button type="button" class="iconBtn" data-phdel aria-label="Remove number">${ic("x")}</button></div>`).join("")}<button type="button" class="btn sm" data-phadd>${ic("plus")}Add another number</button></div>`; }
    case "date": return `<input type="date" ${a} value="${esc(v || "")}">`;
    case "datetime": return `<input type="datetime-local" ${a} value="${esc(String(v || "").slice(0, 16))}">`;
    case "email": return `<input type="email" ${a} value="${esc(v || "")}">`;
    case "auto": return `<input ${a} value="${esc(v || "Auto-generated on save")}" readonly style="background:#f5f7fb">`;
    default: return `<input type="text" ${a} value="${esc(v ?? "")}">`;
  }
}
function readInput(f, el) {
  if (!el) return undefined;
  if (f.t === "bool") return el.checked;
  if (f.t === "phones") return [...el.querySelectorAll("input")].map(i => i.value.trim()).filter(Boolean);
  if (["number", "currency", "percent", "counter"].includes(f.t)) return el.value === "" ? null : Number(el.value);
  return el.value.trim();
}

// ---------- create / edit form
function openForm(m, rec, prefill = {}) {
  if (!guard()) return;
  if (rec && !canEdit(m, rec)) { toast(MGR_WRITE.has(m) || !isManagerUp() ? `You don't have permission to edit ${MODULES[m].label.toLowerCase()}.` : "You can only edit your own records.", true); return; }
  if (!rec && !canCreate(m)) { toast(`You don't have permission to create ${MODULES[m].label.toLowerCase()}.`, true); return; }
  const M = MODULES[m]; const isNew = !rec;
  const data = isNew ? {} : clone(rec);
  if (m === "leads" && !isNew && !data.fullName) data.fullName = personName(data);
  if (isNew) {
    for (const f of M.fields) { if (f.def !== undefined) data[f.k] = f.def === "today" ? todayStr() : f.def; }
    data.owner = ASSIGN_MODULES.includes(m) && assignCfg(m).mode !== "off" && isManagerUp() ? AUTO_OWNER : S.me;
    if (m === "deals") { data.closingDate = addDays(todayStr(), 30); data.pipelineId = pipeById(S.pipe).id; data.stage = openStagesFor(data.pipelineId)[0]; }
    if (m === "tasks") data.dueDate = todayStr();
    if (m === "meetings") { const s = addDays(todayStr(), 1) + "T10:00"; data.start = s; data.end = addDays(todayStr(), 1) + "T11:00"; }
    if (m === "calls") data.callStart = todayStr() + "T" + pad(new Date().getHours()) + ":" + pad(new Date().getMinutes());
    if (m === "invoices") data.dueDate = addDays(todayStr(), 30);
    if (m === "quotes") { data.validUntil = addDays(todayStr(), 30); data.taxPct = 18; data.items = []; }
    if (m === "invoices") { data.taxPct = 18; data.items = []; }
    if (m === "proformas") { data.validUntil = addDays(todayStr(), 15); data.taxPct = 18; data.items = []; data.discType = "%"; data.terms = S.settings.proformaTerms || "1. Prices are valid until the date shown above.\n2. 100% advance payment along with the purchase order.\n3. Goods once sold will not be taken back."; }
    Object.assign(data, prefill);
    if (m === "leads" && !data.leadCreatedAt) data.leadCreatedAt = nowStr().slice(0, 16); // defaults to now; editable only here
  }
  if (DOC_MODS.includes(m)) data.items = data.items || [];
  if (ASSIGN_MODULES.includes(m) && assignCfg(m).mode !== "off" && isNew && isManagerUp()) data.__autoOk = m;
  const quick = isNew && QUICK[m] ? QUICK[m] : null;
  const fieldHtml = f => {
    if (f.t === "items") return `<div class="fi w" id="itemsBox"></div>`;
    if (f.t === "related") {
      return `<div class="fi w"><label>Related To</label><div class="rel2"><select id="relM">${ACT_MODS.map(x => `<option value="${x}" ${x === (data.relatedModule || "deals") ? "selected" : ""}>${MODULES[x].one}</option>`).join("")}</select><select id="relId"></select></div></div>`;
    }
    return `<div class="fi ${f.w ? "w" : ""}" data-fi="${f.k}"${f.showIf && !f.showIf(data) ? ' style="display:none"' : ""}><label for="f_${f.k}">${esc(f.l)}${f.req || f.reqIf || (f.reqNew && isNew) ? ' <span class="req">*</span>' : ""}</label>${f.ro || (f.once && !isNew) ? `<input readonly style="background:#f5f7fb" value="${esc(showValPlain(m, data, f.k))}">` : inputFor(f, data[f.k], "", data)}</div>`;
  };
  let secs;
  if (quick) {
    const qf = quick.map(k => M.fields.find(f => f.k === k)).filter(Boolean);
    const rest = sectionsOf(m).map(s => ({ name: s.name, fields: s.fields.filter(f => !quick.includes(f.k)) })).filter(s => s.fields.length);
    secs = `<div class="fg" style="margin-top:14px">${qf.map(f => fieldHtml({ ...f, w: f.t === "related" ? 1 : 0 })).join("")}</div>
      <details class="more" id="moreDetails"><summary>More details <span class="muted">(optional — address, description and other fields)</span></summary>${rest.map(s => `<div class="fsec">${esc(s.name)}</div><div class="fg">${s.fields.map(fieldHtml).join("")}</div>`).join("")}</details>`;
  } else secs = sectionsOf(m).map(s => `<div class="fsec">${esc(s.name)}</div><div class="fg">${s.fields.map(fieldHtml).join("")}</div>`).join("");
  openModal(`<div class="mh"><h2>${isNew ? "Create" : "Edit"} ${esc(M.one)}</h2><button class="iconBtn" data-act="closeModal" aria-label="Close">${ic("x")}</button></div>
    <form class="mb" id="recForm" novalidate>${secs}</form>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button>${isNew ? `<button class="btn" id="saveNew">Save and New</button>` : ""}<button class="btn pri" id="saveRec">Save</button></div>`);
  const form = $("#recForm");
  modalState.items = data.items ? clone(data.items) : null;
  modalState.taxPct = data.taxPct; modalState.noGst = !!data.noGst; modalState.adjustment = data.adjustment; modalState.discount = data.discount; modalState.discType = data.discType ?? "%";
  form_phonesWire();
  if (modalState.items) renderItemsEditor();
  // related-to picker
  const relM = $("#relM"), relId = $("#relId");
  const fillRel = () => { relId.innerHTML = optionsFor(relM.value, data.relatedId); };
  if (relM) { fillRel(); relM.onchange = () => { data.relatedId = ""; fillRel(); }; }
  // smart defaults between fields
  form.addEventListener("change", e => {
    const k = e.target.dataset.k;
    if (m === "leads" && k === "leadStatus") { const box = form.querySelector('[data-fi="lostReason"]'); if (box) { const on = e.target.value === "Closed Lost"; box.style.display = on ? "" : "none"; if (on) $("#f_lostReason")?.focus(); } }
    if (m === "deals" && k === "stage") { const p = $("#f_probability"); if (p) p.value = stageProb(e.target.value, $("#f_pipelineId")?.value); }
    if (m === "deals" && k === "pipelineId") { const st = $("#f_stage"); const pid = e.target.value; st.innerHTML = stagesFor(pid).map(([o]) => `<option>${esc(o)}</option>`).join(""); const p = $("#f_probability"); if (p) p.value = stageProb(st.value, pid); }
    if (m === "proformas" && k === "leadId") { const L = byId("leads", e.target.value); if (L && !$("#f_subject").value) $("#f_subject").value = `Proforma for ${L.company || MODULES.leads.title(L)}`; }
    if (DOC_MODS.includes(m) && k === "dealId") { const dl = byId("deals", e.target.value); if (dl) { if (dl.accountId) $("#f_accountId").value = dl.accountId; if (dl.contactId) $("#f_contactId").value = dl.contactId; } }
    if (m === "invoices" && k === "quoteId") { const q = byId("quotes", e.target.value); if (q) { ["accountId", "contactId", "dealId"].forEach(x => { if (q[x]) $("#f_" + x).value = q[x]; }); if (!$("#f_subject").value) $("#f_subject").value = q.subject; modalState.items = clone(q.items || []); modalState.taxPct = q.taxPct; modalState.noGst = !!q.noGst; renderItemsEditor(); } }
    if (["contacts", "deals", "quotes", "invoices", "cases"].includes(m) && k === "contactId") { const c = byId("contacts", e.target.value); const a = $("#f_accountId"); if (c && c.accountId && a && !a.value) a.value = c.accountId; }
  });
  const submit = andNew => {
    const out = clone(data);
    let bad = false;
    $$(".fi.err", form).forEach(x => { x.classList.remove("err"); x.querySelector(".em")?.remove(); });
    for (const f of M.fields) {
      if (f.t === "items" || f.t === "auto" || f.ro || (f.once && !isNew)) continue;
      if (f.t === "related") { out.relatedModule = relM.value; out.relatedId = relId.value; if (!relId.value) out.relatedModule = ""; continue; }
      const val = readInput(f, $("#f_" + f.k, form)); out[f.k] = val;
      let msg = "";
      if ((f.req || (f.reqIf && f.reqIf(out)) || (f.reqNew && isNew)) && (val === "" || val == null)) msg = `${f.l} is required`;
      else if (f.t === "email" && val && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) msg = "Enter a valid email address";
      if (msg) { bad = true; const box = form.querySelector(`[data-fi="${f.k}"]`); box?.classList.add("err"); box?.insertAdjacentHTML("beforeend", `<span class="em">${esc(msg)}</span>`); }
    }
    if (m === "leads" && out.leadStatus !== "Closed Lost") out.lostReason = "";
    if (modalState.items) { out.items = modalState.items.filter(it => it.productId || (it.name || "").trim()); out.taxPct = Number(modalState.taxPct) || 0; out.noGst = !!modalState.noGst; out.adjustment = Number(modalState.adjustment) || 0; out.discount = Number(modalState.discount) || 0; out.discType = modalState.discType === "%" ? "%" : "amt"; }
    if (m === "proformas" && !out.accountId && !out.leadId) { bad = true; toast("Choose an account or a lead for this proforma", true); }
    if (bad) { const e1 = form.querySelector(".fi.err"); if (e1 && e1.closest("details")) e1.closest("details").open = true; form.querySelector(".fi.err input, .fi.err select")?.focus(); return; }
    if (isNew && ["leads", "contacts", "accounts"].includes(m) && !modalState.dupOk) {
      const d = findDups(m, out);
      if (d.length) { modalState.dupOk = true; $("#dupWarn")?.remove(); form.insertAdjacentHTML("afterbegin", `<div id="dupWarn" class="banner" style="border-radius:8px;margin-top:12px">⚠️ This may already exist: ${d.map(([mm, r, why]) => `<a data-open="${mm}:${r.id}">${esc(MODULES[mm].title(r))}</a> (${MODULES[mm].one}, ${why})`).join(", ")}. Click <b>Save</b> again to add it anyway.</div>`); form.scrollTop = 0; return; }
    }
    if (m === "deals" && isNew) { /* probability from stage unless typed */ }
    delete out.__autoOk; const afterSave = out.__afterSave; delete out.__afterSave;
    const keepProb = m === "deals" && out.probability !== stageProb(out.stage, out.pipelineId) && out.probability != null;
    const saved = saveRecord(m, out, isNew, { keepProb });
    if (!saved) return;
    if (afterSave && afterSave.startsWith("proforma:")) { const p = byId("proformas", afterSave.slice(9)); if (p) saveRecord("proformas", { ...clone(p), status: "Converted" }, false); }
    if (out.reminder && m === "tasks") askNotify();
    closeModal();
    toast(`${M.one} ${isNew ? "created" : "saved"}`);
    if (andNew) openForm(m, null, prefill);
    else if (isNew && !prefill.__stay) openRecord(m, saved.id);
  };
  $("#saveRec").onclick = e => { e.preventDefault(); submit(false); };
  $("#saveNew") && ($("#saveNew").onclick = e => { e.preventDefault(); submit(true); });
  form.onsubmit = e => { e.preventDefault(); submit(false); };
}
function showValPlain(m, r, k) { const v = getVal(m, r, k); const f = fieldOf(m, k); return f && f.t === "currency" ? money(v) : (v ?? ""); }

// ---------- inline edit on the detail page
function startInlineEdit(el) {
  if (el.querySelector("input,select,textarea")) return;
  const m = el.dataset.m, id = el.dataset.id, k = el.dataset.ie; const rec = byId(m, id); const f = fieldOf(m, k);
  if (!rec || !f || !guard()) return;
  if (!canEdit(m, rec)) { toast("You don't have permission to edit this record.", true); return; }
  if (f.t === "related" || f.t === "phones") { openForm(m, rec); return; }
  el.innerHTML = inputFor(f, rec[k], "", rec);
  const inp = el.querySelector("input,select,textarea"); inp.removeAttribute("id"); inp.focus();
  let done = false, touched = false; // clicking a field and leaving it must not save (or mark the record modified)
  inp.addEventListener("input", () => { touched = true; }); inp.addEventListener("change", () => { touched = true; });
  const commit = save => {
    if (done) return; done = true;
    if (save && touched) {
      const val = readInput(f, inp);
      if (f.req && (val === "" || val == null)) { toast(`${f.l} is required`, true); scheduleRender(); return; }
      if (f.t === "email" && val && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) { toast("Enter a valid email address", true); scheduleRender(); return; }
      if (m === "leads" && k === "leadStatus" && val !== rec[k]) { setField(m, id, k, val); scheduleRender(); return; }
      if (String(val ?? "") !== String(rec[k] ?? "")) { const r2 = clone(rec); r2[k] = val; saveRecord(m, r2, false); toast("Saved"); }
    }
    scheduleRender();
  };
  inp.addEventListener("keydown", e => { if (e.key === "Escape") commit(false); if (e.key === "Enter" && f.t !== "textarea") { e.preventDefault(); commit(true); } });
  inp.addEventListener("blur", () => commit(true));
  if (["select", "owner", "lookup", "bool", "date", "stage", "pipeline"].includes(f.t)) inp.addEventListener("change", () => commit(true));
}

/* =====================================================================
   HEX CRM — home dashboard, activities & calendar, reports,
   workflow rules, settings, special actions, event wiring, boot
   ===================================================================== */

// ---------- charts (simple, accessible HTML bars)
function barList(rows, fmt, color) {
  const max = Math.max(1, ...rows.map(r => Math.abs(r[1])));
  if (!rows.length) return `<div class="muted">No data yet.</div>`;
  return `<div class="bars">${rows.map(([l, v, c]) => `<div class="bar"><span class="lab" title="${esc(l)}">${esc(l)}</span><span class="tr"><span class="fl" style="width:${(Math.abs(v) / max * 100).toFixed(1)}%;background:${c || color || "var(--pri)"}"></span></span><span class="val">${esc(fmt(v))}</span></div>`).join("")}</div>`;
}
function colChart(rows, fmt, color) {
  const max = Math.max(1, ...rows.map(r => r[1]));
  if (!rows.length) return `<div class="muted">No data yet.</div>`;
  return `<div class="cols">${rows.map(([l, v]) => `<div class="c" title="${esc(l)}: ${esc(fmt(v))}"><span class="tv">${esc(fmt(v))}</span><span class="b" style="height:${(v / max * 82).toFixed(1)}%;background:${color || "var(--pri)"}"></span><small>${esc(l)}</small></div>`).join("")}</div>`;
}

// ---------- home dashboard
function renderHome() {
  const showDash = canViewSub("home.dashboard");
  const showLa = !isMarketing() && canViewSub("home.leadActivity");
  const t = todayStr(); const ym = t.slice(0, 7);
  const deals = vis("deals"); const open = deals.filter(isOpenDeal);
  const pipe = open.reduce((s, d) => s + (Number(d.amount) || 0), 0);
  const weighted = open.reduce((s, d) => s + (Number(d.amount) || 0) * (Number(d.probability) || 0) / 100, 0);
  const won = deals.filter(d => d.stage === "Closed Won");
  const wonMonth = won.filter(d => String(d.closingDate).slice(0, 7) === ym);
  const wonQ = won.reduce((s, d) => s + (Number(d.amount) || 0), 0);
  const closed = deals.filter(d => !isOpenDeal(d));
  const winRate = closed.length ? Math.round(won.length / closed.length * 100) : 0;
  const newLeads = vis("leads").filter(l => dayDiff(t, String(l.createdAt).slice(0, 10)) <= 7).length;
  const myTasks = vis("tasks").filter(x => x.status !== "Completed" && x.owner === S.me).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  const overdueAll = vis("tasks").filter(x => x.status !== "Completed" && x.dueDate && x.dueDate < t).length;
  const meets = vis("meetings").filter(x => String(x.start).slice(0, 10) >= t).sort((a, b) => String(a.start).localeCompare(String(b.start))).slice(0, 6);
  const closing = open.filter(d => String(d.closingDate).slice(0, 7) === ym || d.closingDate < t).sort((a, b) => String(a.closingDate).localeCompare(String(b.closingDate))).slice(0, 7);
  const byStage = allOpenStages().map(s => [s, open.filter(d => d.stage === s).reduce((a, d) => a + (Number(d.amount) || 0), 0), stageColor(s)]).filter((x, i, a) => x[1] > 0 || pipelines().length === 1);
  const srcCounts = {}; vis("leads").forEach(l => { const k = l.leadSource || "Unknown"; srcCounts[k] = (srcCounts[k] || 0) + 1; });
  const bySource = Object.entries(srcCounts).sort((a, b) => b[1] - a[1]).slice(0, 7);
  // won revenue, last 6 months
  const months = []; const d0 = new Date(t + "T00:00:00");
  for (let i = 5; i >= 0; i--) { const d = new Date(d0.getFullYear(), d0.getMonth() - i, 1); months.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); }
  const wonByMonth = months.map(mo => [MONTHS[+mo.slice(5) - 1], won.filter(d => String(d.closingDate).slice(0, 7) === mo).reduce((s, d) => s + (Number(d.amount) || 0), 0)]);
  // only records someone edited after creating them: a new or imported record isn't "modified"
  const edited = r => r.updatedAt && String(r.updatedAt).slice(0, 16) !== String(r.createdAt || "").slice(0, 16);
  const recent = MOD_KEYS.filter(canOpen).flatMap(m => vis(m).filter(edited).map(r => [m, r])).sort((a, b) => String(b[1].updatedAt).localeCompare(String(a[1].updatedAt))).slice(0, 8);
  const hr = new Date().getHours(); const greet = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  const dashHtml = showDash ? `<div class="kpis">
      <div class="card kpi"><div class="l">Open pipeline</div><div class="v">${money(pipe, 1)}</div><div class="s">${open.length} open deals · weighted ${money(weighted, 1)}</div></div>
      <div class="card kpi"><div class="l">Won this month</div><div class="v" style="color:var(--ok)">${money(wonMonth.reduce((s, d) => s + (Number(d.amount) || 0), 0), 1)}</div><div class="s">${wonMonth.length} deal${wonMonth.length === 1 ? "" : "s"} · ${winRate}% win rate overall</div></div>
      <div class="card kpi"><div class="l">New leads (7 days)</div><div class="v">${newLeads}</div><div class="s">${vis("leads").length} leads in total</div></div>
      <div class="card kpi"><div class="l">Open tasks</div><div class="v">${vis("tasks").filter(x => x.status !== "Completed").length}</div><div class="s"><span class="${overdueAll ? "over" : ""}">${overdueAll} overdue</span> · ${myTasks.length} assigned to you</div></div>
    </div>
    <div class="dash">
      <div class="card"><div class="cardH"><h3>Pipeline by stage</h3><span class="sp"></span>${canOpen("deals") ? `<a data-go="deals">View deals</a>` : ""}</div><div class="cardB">${barList(byStage, v => money(v, 1))}</div></div>
      <div class="card"><div class="cardH"><h3>Revenue won · last 6 months</h3><span class="sp"></span><span class="muted" style="font-size:12px">Total won ${money(wonQ, 1)}</span></div><div class="cardB">${colChart(wonByMonth, v => money(v, 1), "var(--ok)")}</div></div>
      <div class="card"><div class="cardH"><h3>My open tasks</h3><span class="pill">${myTasks.length}</span><span class="sp"></span>${canCreate("tasks") ? `<button class="btn sm" data-act="create" data-m="tasks">${ic("plus")}Task</button>` : ""}</div><div class="cardB mini">
        ${myTasks.slice(0, 7).map(x => `<div class="row"><input type="checkbox" data-change="doneTask" data-id="${x.id}" aria-label="Mark complete"><span class="sp"><a data-open="tasks:${x.id}">${esc(x.subject)}</a><br><small class="muted">${esc(relatedLabel(x) || "—")}</small></span><span class="${x.dueDate && x.dueDate < t ? "over" : "muted"}" style="font-size:12px">${x.dueDate === t ? "Today" : esc(fmtDate(x.dueDate))}</span></div>`).join("") || `<div class="muted">You're all caught up.</div>`}</div></div>
      <div class="card"><div class="cardH"><h3>Upcoming meetings</h3><span class="sp"></span>${canViewSub("activities.calendar") ? `<a data-act="calendar">Open calendar</a>` : ""}</div><div class="cardB mini">
        ${meets.map(x => `<div class="row">${ic("meetings")}<span class="sp"><a data-open="meetings:${x.id}">${esc(x.title)}</a><br><small class="muted">${esc(x.location || "")}</small></span><span class="muted" style="font-size:12px">${esc(fmtDT(x.start))}</span></div>`).join("") || `<div class="muted">No upcoming meetings.</div>`}</div></div>
      <div class="card"><div class="cardH"><h3>Deals closing this month</h3><span class="sp"></span></div><div class="cardB mini">
        ${closing.map(d => `<div class="row"><span class="sp"><a data-open="deals:${d.id}">${esc(d.name)}</a><br><small class="muted">${esc(d.stage)}</small></span><b>${money(d.amount, 1)}</b><span class="${d.closingDate < t ? "over" : "muted"}" style="font-size:12px;width:84px;text-align:right">${esc(fmtDate(d.closingDate))}</span></div>`).join("") || `<div class="muted">Nothing closing this month.</div>`}</div></div>
      <div class="card"><div class="cardH"><h3>Leads by source</h3><span class="sp"></span>${canOpen("leads") ? `<a data-go="leads">View leads</a>` : ""}</div><div class="cardB">${barList(bySource, v => v + "", "var(--vio)")}</div></div>
      <div class="card full"><div class="cardH"><h3>Recently modified</h3></div><div class="tblWrap"><table class="t"><thead><tr><th class="nos">Record</th><th class="nos">Module</th><th class="nos">Owner</th><th class="nos">Modified</th></tr></thead><tbody>
        ${recent.map(([m, r]) => `<tr><td>${showVal(m, r, "_title")}</td><td>${pill(MODULES[m].one)}</td><td>${ownerChip(r.owner)}</td><td class="muted">${esc(fmtAgo(r.updatedAt))}</td></tr>`).join("")}</tbody></table></div></div>
    </div>` : "";
  return `<div class="ph"><div><h1>${greet}, ${esc(String(S.me).split(" ")[0])}</h1><div class="muted" style="margin-top:3px">Here's what's happening across ${esc(S.settings.company || "your business")} today, ${esc(fmtDate(t))}.</div></div><span class="sp"></span>${homeQuick()}</div>
    ${gettingStarted()}
    ${dashHtml}
    ${showLa ? `<div class="card" id="leadActivity"></div>` : ""}
    ${!showDash && !showLa ? `<div class="card empty"><b>No dashboard widgets enabled</b>Ask your Admin for Home access.</div>` : ""}`;
}

// ---------- activities & calendar
function renderActivities() {
  const tabs = [["tasks", "Tasks", "tasks"], ["meetings", "Meetings", "meetings"], ["calls", "Calls", "calls"], ["calendar", "Calendar", "cal"]].filter(([k]) => canViewSub("activities." + k));
  if (!tabs.length) return `<div class="card empty"><b>No activity tabs enabled</b>Ask your Admin for access.</div>`;
  const tab = tabs.some(([k]) => k === S.actTab) ? S.actTab : tabs[0][0];
  S.actTab = tab;
  const seg = `<div class="seg" style="margin-bottom:14px">${tabs.map(([k, l, i]) => `<button class="${tab === k ? "on" : ""}" data-act="actTab" data-v="${k}">${ic(i)}${l}</button>`).join("")}</div>`;
  if (tab === "calendar") return seg + renderCalendar();
  return seg + renderModule(tab);
}
function renderCalendar() {
  const base = S.calMonth || todayStr().slice(0, 7);
  const [y, mo] = base.split("-").map(Number);
  const first = new Date(y, mo - 1, 1); const startDow = (first.getDay() + 6) % 7; // Monday first
  const start = new Date(y, mo - 1, 1 - startDow);
  const ev = {};
  const add = (d, html) => { (ev[d] = ev[d] || []).push(html); };
  vis("meetings").forEach(r => add(String(r.start).slice(0, 10), `<a class="ev m" data-open="meetings:${r.id}" title="${esc(r.title)}">${esc(String(r.start).slice(11, 16))} ${esc(r.title)}</a>`));
  vis("tasks").filter(r => r.status !== "Completed").forEach(r => add(r.dueDate, `<a class="ev t" data-open="tasks:${r.id}" title="${esc(r.subject)}">☐ ${esc(r.subject)}</a>`));
  vis("calls").forEach(r => add(String(r.callStart).slice(0, 10), `<a class="ev c" data-open="calls:${r.id}" title="${esc(r.subject)}">✆ ${esc(r.subject)}</a>`));
  let cells = "";
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const ds = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    cells += `<div class="day ${d.getMonth() !== mo - 1 ? "out" : ""} ${ds === todayStr() ? "today" : ""}"><span class="d">${d.getDate()}</span>${(ev[ds] || []).slice(0, 4).join("")}${(ev[ds] || []).length > 4 ? `<small class="muted">+${ev[ds].length - 4} more</small>` : ""}</div>`;
  }
  return `<div class="card"><div class="cardH"><button class="iconBtn" data-act="calNav" data-d="-1" aria-label="Previous month">${ic("left")}</button><h3 style="min-width:150px;text-align:center">${MONTHS[mo - 1]} ${y}</h3><button class="iconBtn" data-act="calNav" data-d="1" aria-label="Next month">${ic("right")}</button><button class="btn sm" data-act="calNav" data-d="0">Today</button><span class="sp"></span>
    <span class="pill blue">Meetings</span><span class="pill amber">Tasks</span><span class="pill teal">Calls</span>${canCreate("meetings") ? `<button class="btn sm pri" data-act="create" data-m="meetings">${ic("plus")}Meeting</button>` : ""}</div>
    <div class="cal">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(x => `<div class="dn">${x}</div>`).join("")}${cells}</div></div>`;
}

// ---------- reports
const MONTH_FIELD = k => k.startsWith("month:");
const BUILTIN_REPORTS = [
  { id: "b_pipeline", name: "Pipeline by Stage", module: "deals", groupBy: "stage", measure: "sum:amount", filter: { field: "stage", op: "open" }, folder: "Deal Reports" },
  { id: "b_forecast", name: "Sales Forecast (weighted) by Closing Month", module: "deals", groupBy: "month:closingDate", measure: "sum:expectedRevenue", filter: { field: "stage", op: "open" }, folder: "Deal Reports" },
  { id: "b_owner", name: "Open Deals by Owner", module: "deals", groupBy: "owner", measure: "sum:amount", filter: { field: "stage", op: "open" }, folder: "Deal Reports" },
  { id: "b_won", name: "Won Revenue by Month", module: "deals", groupBy: "month:closingDate", measure: "sum:amount", filter: { field: "stage", op: "is", value: "Closed Won" }, folder: "Deal Reports" },
  { id: "b_lsrc", name: "Leads by Source", module: "leads", groupBy: "leadSource", measure: "count", folder: "Lead Reports" },
  { id: "b_lstatus", name: "Leads by Status", module: "leads", groupBy: "leadStatus", measure: "count", folder: "Lead Reports" },
  { id: "b_lowner", name: "Leads by Owner", module: "leads", groupBy: "owner", measure: "count", folder: "Lead Reports" },
  { id: "b_tasks", name: "Open Tasks by Owner", module: "tasks", groupBy: "owner", measure: "count", filter: { field: "status", op: "is not", value: "Completed" }, folder: "Activity Reports" },
  { id: "b_calls", name: "Calls by Result", module: "calls", groupBy: "result", measure: "count", folder: "Activity Reports" },
  { id: "b_inv", name: "Invoice Value by Status", module: "invoices", groupBy: "status", measure: "sum:grandTotal", folder: "Inventory Reports" },
  { id: "b_quote", name: "Quotes by Stage", module: "quotes", groupBy: "stage", measure: "sum:grandTotal", folder: "Inventory Reports" },
  { id: "b_cases", name: "Open Cases by Priority", module: "cases", groupBy: "priority", measure: "count", filter: { field: "status", op: "is not", value: "Closed" }, folder: "Support Reports" },
  { id: "b_acc", name: "Accounts by Industry", module: "accounts", groupBy: "industry", measure: "count", folder: "Account Reports" },
];
function runReport(rp) {
  const m = rp.module; if (!MODULES[m]) return { rows: [], total: 0, n: 0 };
  let recs = vis(m);
  const fl = rp.filter;
  if (fl && fl.field) {
    if (fl.op === "open") recs = recs.filter(isOpenDeal);
    else recs = recs.filter(r => condMatch(m, m === "invoices" && fl.field === "status" ? { ...r, status: invStatus(r) } : r, fl));
  }
  const g = {};
  for (const r of recs) {
    let key;
    if (MONTH_FIELD(rp.groupBy)) { const v = String(r[rp.groupBy.slice(6)] || "").slice(0, 7); key = v || "(none)"; }
    else { key = m === "invoices" && rp.groupBy === "status" ? invStatus(r) : plainVal(m, r, rp.groupBy); key = key === "" || key == null ? "(none)" : String(key); }
    const val = rp.measure === "count" ? 1 : Number(getVal(m, r, rp.measure.slice(4))) || 0;
    if (!g[key]) g[key] = { v: 0, n: 0 }; g[key].v += val; g[key].n++;
  }
  let rows = Object.entries(g).map(([k, o]) => [k, o.v, o.n]);
  if (MONTH_FIELD(rp.groupBy)) rows.sort((a, b) => a[0].localeCompare(b[0]));
  else if (rp.groupBy === "stage" && m === "deals") rows.sort((a, b) => allStageNames().indexOf(a[0]) - allStageNames().indexOf(b[0]));
  else rows.sort((a, b) => b[1] - a[1]);
  return { rows, total: rows.reduce((s, r) => s + r[1], 0), n: recs.length };
}
const monthLabel = k => /^\d{4}-\d{2}$/.test(k) ? `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}` : k;
function groupLabel(rp) { return MONTH_FIELD(rp.groupBy) ? `${fieldOf(rp.module, rp.groupBy.slice(6))?.l || ""} (month)` : fieldOf(rp.module, rp.groupBy)?.l || rp.groupBy; }
function measureLabel(rp) { if (rp.measure === "count") return "Record count"; const f = fieldOf(rp.module, rp.measure.slice(4)); return "Sum of " + (f?.l || rp.measure.slice(4)); }
function renderReports() {
  const all = [...(canViewSub("reports.builtin") ? BUILTIN_REPORTS : []), ...(canViewSub("reports.custom") ? S.data.reports.map(r => ({ ...r, folder: "My Reports", custom: 1 })) : [])];
  if (!all.length) return `<div class="ph"><h1>Reports</h1><span class="sp"></span>${canCreateSub("reports.custom") ? `<button class="btn pri" data-act="newReport">${ic("plus")}Create Report</button>` : ""}</div><div class="card empty"><b>No reports available</b>Ask your Admin for Reports access.</div>`;
  const rp = all.find(r => r.id === S.report) || all[0];
  const folders = [...new Set(all.map(r => r.folder))];
  const res = runReport(rp);
  const isMoney = rp.measure !== "count" && fieldOf(rp.module, rp.measure.slice(4))?.t === "currency";
  const fmt = v => isMoney ? money(v) : num(v);
  const chartRows = res.rows.map(([k, v]) => [monthLabel(k), v, rp.module === "deals" && rp.groupBy === "stage" ? stageColor(k) : null]);
  const chart = MONTH_FIELD(rp.groupBy) ? colChart(chartRows, v => isMoney ? money(v, 1) : num(v)) : barList(chartRows, v => isMoney ? money(v, 1) : num(v));
  return `<div class="ph"><h1>Reports</h1><span class="sp"></span>${canCreateSub("reports.custom") ? `<button class="btn pri" data-act="newReport">${ic("plus")}Create Report</button>` : ""}</div>
    <div class="rp"><div class="card rlist" style="padding:6px">${folders.map(f => `<div class="grp">${esc(f)}</div>${all.filter(r => r.folder === f).map(r => `<a class="${r.id === rp.id ? "on" : ""}" data-act="pickReport" data-v="${r.id}">${esc(r.name)}</a>`).join("")}`).join("")}</div>
    <div><div class="card" style="margin-bottom:14px"><div class="cardH"><h3>${esc(rp.name)}</h3><span class="sp"></span>
      <span class="muted" style="font-size:12.5px">${esc(MODULES[rp.module]?.label || "")} · grouped by ${esc(groupLabel(rp))} · ${esc(measureLabel(rp))}</span>
      ${rp.custom ? `${canEditSub("reports.custom") ? `<button class="btn sm" data-act="editReport" data-v="${rp.id}">${ic("edit")}Edit</button>` : ""}${canDeleteSub("reports.custom") ? `<button class="iconBtn" data-act="delReport" data-v="${rp.id}" aria-label="Delete report">${ic("trash")}</button>` : ""}` : ""}
      <button class="btn sm" data-act="exportReport" data-v="${rp.id}">${ic("download")}Export</button></div>
      <div class="cardB">${chart}</div></div>
      <div class="card"><div class="tblWrap"><table class="t"><thead><tr><th class="nos">${esc(groupLabel(rp))}</th><th class="nos num">Records</th>${rp.measure === "count" ? "" : `<th class="nos num">${esc(measureLabel(rp))}</th>`}<th class="nos num">Share</th></tr></thead><tbody>
      ${res.rows.map(([k, v, n]) => `<tr><td>${esc(monthLabel(k))}</td><td class="num">${n}</td>${rp.measure === "count" ? "" : `<td class="num"><b>${esc(fmt(v))}</b></td>`}<td class="num">${res.total ? Math.round(v / res.total * 100) : 0}%</td></tr>`).join("") || `<tr><td colspan="${rp.measure === "count" ? 3 : 4}" class="muted">No matching records.</td></tr>`}
      ${res.rows.length ? `<tr><td><b>Total</b></td><td class="num"><b>${res.n}</b></td>${rp.measure === "count" ? "" : `<td class="num"><b>${esc(fmt(res.total))}</b></td>`}<td class="num">100%</td></tr>` : ""}</tbody></table></div></div></div></div>`;
}
function reportForm(existing) {
  if (!guard()) return;
  if (existing ? !canEditSub("reports.custom") : !canCreateSub("reports.custom")) { toast("You don't have permission to modify reports.", true); return; }
  const rp = existing ? clone(existing) : { name: "", module: "deals", groupBy: "stage", measure: "count", filter: { field: "", op: "is", value: "" } };
  const draw = () => {
    const M = MODULES[rp.module];
    const groupable = M.fields.filter(f => ["select", "owner", "lookup", "text", "bool"].includes(f.t) && f.k !== "description");
    const dates = M.fields.filter(f => f.t === "date" || f.t === "datetime");
    const nums = M.fields.filter(f => ["currency", "number", "percent"].includes(f.t)).concat(["quotes", "invoices"].includes(rp.module) ? [F("grandTotal", "Grand Total", "currency")] : []);
    $("#rpBody").innerHTML = `<div class="fg">
      <div class="fi w"><label>Report name <span class="req">*</span></label><input id="rpName" value="${esc(rp.name)}" placeholder="e.g. Deals by Lead Source"></div>
      <div class="fi"><label>Module</label><select id="rpMod">${MOD_KEYS.filter(canOpen).map(k => `<option value="${k}" ${k === rp.module ? "selected" : ""}>${MODULES[k].label}</option>`).join("")}</select></div>
      <div class="fi"><label>Group by</label><select id="rpGrp">${groupable.map(f => `<option value="${f.k}" ${f.k === rp.groupBy ? "selected" : ""}>${esc(f.l)}</option>`).join("")}${dates.map(f => `<option value="month:${f.k}" ${"month:" + f.k === rp.groupBy ? "selected" : ""}>${esc(f.l)} (by month)</option>`).join("")}</select></div>
      <div class="fi"><label>Measure</label><select id="rpMeas"><option value="count">Record count</option>${nums.map(f => `<option value="sum:${f.k}" ${"sum:" + f.k === rp.measure ? "selected" : ""}>Sum of ${esc(f.l)}</option>`).join("")}</select></div>
      <div class="fi"><label>Filter (optional)</label><div class="rel2" style="grid-template-columns:1fr 110px 1fr"><select id="rpFf"><option value="">No filter</option>${M.fields.filter(f => !["items", "textarea", "related"].includes(f.t)).map(f => `<option value="${f.k}" ${f.k === rp.filter?.field ? "selected" : ""}>${esc(f.l)}</option>`).join("")}</select>
        <select id="rpFo">${["is", "is not", "contains", ">", "<"].map(o => `<option ${o === rp.filter?.op ? "selected" : ""}>${o}</option>`).join("")}</select><input id="rpFv" value="${esc(rp.filter?.value || "")}" placeholder="value"></div></div></div>`;
    $("#rpMod").onchange = e => { rp.module = e.target.value; rp.groupBy = MODULES[rp.module].fields.find(f => f.t === "select")?.k || "owner"; rp.measure = "count"; rp.filter = { field: "", op: "is", value: "" }; rp.name = $("#rpName").value; draw(); };
  };
  openModal(`<div class="mh"><h2>${existing ? "Edit" : "Create"} Report</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div><div class="mb" id="rpBody" style="padding-top:14px"></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="rpSave">Save &amp; run</button></div>`, "sm");
  draw();
  $("#rpSave").onclick = () => {
    rp.name = $("#rpName").value.trim(); rp.module = $("#rpMod").value; rp.groupBy = $("#rpGrp").value; rp.measure = $("#rpMeas").value;
    rp.filter = { field: $("#rpFf").value, op: $("#rpFo").value, value: $("#rpFv").value };
    if (!rp.name) { $("#rpName").focus(); toast("Give the report a name", true); return; }
    rp.id = rp.id || uid("rpt"); rp.createdAt = rp.createdAt || nowStr(); rp.owner = rp.owner || S.me; rp.updatedAt = nowStr();
    Store.put("reports", rp); S.report = rp.id; closeModal(); toast("Report saved");
  };
}

// ---------- workflow rules
const TRIG = { create: "is created", edit: "is edited", create_or_edit: "is created or edited" };
function renderWorkflows() {
  const wfs = [...S.data.workflows].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const canCr = canEditAuto() && canCreateSub("automation.workflows");
  const canEd = canEditAuto() && canEditSub("automation.workflows");
  const canDl = canDeleteSub("automation.workflows");
  return `<div class="ph"><div class="muted">When a record matches a rule, the CRM creates follow-up tasks or updates fields for you.</div><span class="sp"></span>${canCr ? `<button class="btn pri" data-act="newWf">${ic("plus")}Create Rule</button>` : ""}</div>
    <div class="card">${wfs.map(w => {
      const c = w.condition?.field ? `<code>${esc(fieldOf(w.module, w.condition.field)?.l || w.condition.field)}</code> ${esc(w.condition.op)} ${["is empty", "is not empty"].includes(w.condition.op) ? "" : `<code>${esc(w.condition.value)}</code>`}` : "<i>any record</i>";
      const acts = (w.actions || []).map(a => a.type === "task" ? `create task <code>${esc(a.subject)}</code> due in ${a.dueDays || 0} day(s), priority ${esc(a.priority || "Normal")}` : `set <code>${esc(fieldOf(w.module, a.field)?.l || a.field)}</code> to <code>${esc(a.value)}</code>`).join("; then ");
      return `<div class="wf"><label class="sw" title="${w.active ? "Active" : "Inactive"}"><input type="checkbox" data-change="wfToggle" data-id="${w.id}" ${w.active ? "checked" : ""} ${canEd ? "" : "disabled"}><span></span></label>
        <div class="body"><div class="t">${esc(w.name)}</div><div class="rule">When a <b>${esc(MODULES[w.module]?.one || w.module)}</b> ${esc(TRIG[w.trigger] || w.trigger)} and ${c} → ${acts || "<i>no actions</i>"}</div></div>
        ${canEd ? `<button class="btn sm" data-act="editWf" data-id="${w.id}">${ic("edit")}Edit</button>` : ""}${canDl ? `<button class="iconBtn" data-act="delWf" data-id="${w.id}" aria-label="Delete rule">${ic("trash")}</button>` : ""}</div>`;
    }).join("") || `<div class="empty"><b>No workflow rules yet</b>Create one to automate follow-ups.</div>`}</div>
    <p class="hint" style="margin-top:12px">Rules run in the browser when a record is saved. On edits, a rule fires only when its condition newly becomes true, so it won't repeat on every save.</p>`;
}
function wfForm(existing) {
  if (!guard()) return;
  if (!canEditAuto() || (existing ? !canEditSub("automation.workflows") : !canCreateSub("automation.workflows"))) { toast("You don't have permission to modify workflow rules.", true); return; }
  const w = existing ? clone(existing) : { name: "", module: "leads", trigger: "create", active: true, condition: { field: "", op: "is", value: "" }, actions: [{ type: "task", subject: "Follow up", dueDays: 1, priority: "Normal" }] };
  const draw = () => {
    const M = MODULES[w.module]; const fields = M.fields.filter(f => !["items", "textarea", "related", "auto"].includes(f.t) && !f.ro);
    const fopt = cur => fields.map(f => `<option value="${f.k}" ${f.k === cur ? "selected" : ""}>${esc(f.l)}</option>`).join("");
    const condF = fieldOf(w.module, w.condition.field);
    const valInput = (f, v, id) => f && (f.t === "select" || f.t === "owner") ? `<select id="${id}">${(f.t === "owner" ? S.settings.users : f.o).map(o => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>` : `<input id="${id}" value="${esc(v ?? "")}" placeholder="value">`;
    $("#wfBody").innerHTML = `<div class="fg">
      <div class="fi w"><label>Rule name <span class="req">*</span></label><input id="wfName" value="${esc(w.name)}" placeholder="e.g. Hot lead → call within a day"></div>
      <div class="fi"><label>Module</label><select id="wfMod">${MOD_KEYS.map(k => `<option value="${k}" ${k === w.module ? "selected" : ""}>${MODULES[k].label}</option>`).join("")}</select></div>
      <div class="fi"><label>When a record…</label><select id="wfTrig">${Object.entries(TRIG).map(([k, l]) => `<option value="${k}" ${k === w.trigger ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="fi w"><label>Condition</label><div class="rel2" style="grid-template-columns:1fr 130px 1fr"><select id="wfCf"><option value="">All records</option>${fopt(w.condition.field)}</select>
        <select id="wfCo">${["is", "is not", "contains", "is empty", "is not empty", ">", "<"].map(o => `<option ${o === w.condition.op ? "selected" : ""}>${o}</option>`).join("")}</select>${valInput(condF, w.condition.value, "wfCv")}</div></div></div>
      <div class="fsec">Actions</div>
      ${w.actions.map((a, i) => `<div class="act"><div class="fi"><label>Action</label><select data-ai="${i}" data-af="type"><option value="task" ${a.type === "task" ? "selected" : ""}>Create a task</option><option value="field" ${a.type === "field" ? "selected" : ""}>Update a field</option></select></div>
        ${a.type === "task" ? `<div class="fg" style="grid-template-columns:2fr 1fr 1fr;gap:8px"><div class="fi"><label>Task subject</label><input data-ai="${i}" data-af="subject" value="${esc(a.subject || "")}"></div><div class="fi"><label>Due in (days)</label><input type="number" data-ai="${i}" data-af="dueDays" value="${esc(a.dueDays ?? 1)}"></div><div class="fi"><label>Priority</label><select data-ai="${i}" data-af="priority">${["Highest", "High", "Normal", "Low", "Lowest"].map(p => `<option ${p === a.priority ? "selected" : ""}>${p}</option>`).join("")}</select></div></div>`
        : `<div class="fg" style="gap:8px"><div class="fi"><label>Field</label><select data-ai="${i}" data-af="field"><option value="">Choose…</option>${fopt(a.field)}</select></div><div class="fi"><label>New value</label>${(() => { const f = fieldOf(w.module, a.field); return f && (f.t === "select" || f.t === "owner") ? `<select data-ai="${i}" data-af="value">${(f.t === "owner" ? S.settings.users : f.o).map(o => `<option ${o === a.value ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>` : `<input data-ai="${i}" data-af="value" value="${esc(a.value ?? "")}">`; })()}</div></div>`}
        <button type="button" class="iconBtn" data-adel="${i}" aria-label="Remove action">${ic("trash")}</button></div>`).join("")}
      <button type="button" class="btn sm" id="wfAdd">${ic("plus")}Add action</button>`;
    const sync = () => { w.name = $("#wfName").value; w.trigger = $("#wfTrig").value; w.condition = { field: $("#wfCf").value, op: $("#wfCo").value, value: $("#wfCv").value }; $$("[data-ai]").forEach(el => { const a = w.actions[+el.dataset.ai]; a[el.dataset.af] = el.dataset.af === "dueDays" ? Number(el.value) : el.value; }); };
    $("#wfMod").onchange = e => { sync(); w.module = e.target.value; w.condition = { field: "", op: "is", value: "" }; w.actions.forEach(a => { if (a.type === "field") { a.field = ""; a.value = ""; } }); draw(); };
    $("#wfCf").onchange = () => { sync(); w.condition.value = ""; draw(); };
    $$("[data-af=type],[data-af=field]").forEach(el => el.onchange = () => { sync(); draw(); });
    $("#wfAdd").onclick = () => { sync(); w.actions.push({ type: "task", subject: "Follow up", dueDays: 1, priority: "Normal" }); draw(); };
    $$("[data-adel]").forEach(b => b.onclick = () => { sync(); w.actions.splice(+b.dataset.adel, 1); draw(); });
    modalState.sync = sync;
  };
  openModal(`<div class="mh"><h2>${existing ? "Edit" : "Create"} Workflow Rule</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div><div class="mb" id="wfBody" style="padding-top:14px"></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="wfSave">Save rule</button></div>`);
  draw();
  $("#wfSave").onclick = () => {
    modalState.sync(); w.name = w.name.trim();
    if (!w.name) { toast("Give the rule a name", true); $("#wfName").focus(); return; }
    w.actions = w.actions.filter(a => a.type === "task" ? a.subject : a.field);
    if (!w.actions.length) { toast("Add at least one action", true); return; }
    w.id = w.id || uid("wf"); w.createdAt = w.createdAt || nowStr(); w.updatedAt = nowStr();
    Store.put("workflows", w); closeModal(); toast("Workflow rule saved");
  };
}

// ---------- special actions
function convertLead(id) {
  const L = byId("leads", id); if (!L || !guard()) return;
  if (!canEdit("leads", L) || !canCreate("contacts")) { toast("You don't have permission to convert leads.", true); return; }
  const match = S.data.accounts.find(a => a.name && L.company && a.name.trim().toLowerCase() === L.company.trim().toLowerCase());
  openModal(`<div class="mh"><h2>Convert Lead: ${esc(MODULES.leads.title(L))}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="fg">
      <div class="fi w"><label>Account</label><select id="cvAcc"><option value="__new">Create new account: ${esc(L.company || "(no company)")}</option>${S.data.accounts.map(a => `<option value="${a.id}" ${match && match.id === a.id ? "selected" : ""}>Add to existing: ${esc(a.name)}</option>`).join("")}</select></div>
      <div class="fi w"><label>Contact</label><input readonly style="background:#f5f7fb" value="Create new contact: ${esc(MODULES.leads.title(L))}"></div>
      <div class="fi w"><label class="chk" style="font-weight:700"><input type="checkbox" id="cvDeal" checked> Create a new deal for this account</label></div>
      <div class="fi"><label>Deal name</label><input id="cvName" value="${esc((L.company || MODULES.leads.title(L)) + " – New Deal")}"></div>
      <div class="fi"><label>Amount</label><input id="cvAmt" type="number" step="any" placeholder="0"></div>
      <div class="fi"><label>Closing date</label><input id="cvClose" type="date" value="${addDays(todayStr(), 30)}"></div>
      <div class="fi"><label>Stage</label><select id="cvStage">${openStagesFor(pipelines()[0].id).map(s => `<option>${esc(s)}</option>`).join("")}</select></div>
      <div class="fi"><label>Record owner</label><select id="cvOwner">${(S.settings.users || []).map(u => `<option ${u === (L.owner || S.me) ? "selected" : ""}>${esc(u)}</option>`).join("")}</select></div>
    </div><p class="hint">The lead's notes and activities move to the new contact, and the lead is removed from Leads.</p></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="cvGo">Convert</button></div>`);
  $("#cvDeal").onchange = e => ["cvName", "cvAmt", "cvClose", "cvStage"].forEach(i => $("#" + i).disabled = !e.target.checked);
  $("#cvGo").onclick = () => {
    const deal = $("#cvDeal").checked ? { name: $("#cvName").value.trim(), amount: Number($("#cvAmt").value) || 0, closingDate: $("#cvClose").value, stage: $("#cvStage").value } : null;
    const c = convertLeadCore(L, { owner: $("#cvOwner").value, accId: $("#cvAcc").value, deal });
    closeModal(); toast("Lead converted"); openRecord("contacts", c.id);
  };
}
function convertLeadCore(L, { owner, accId, deal }) {
    const id = L.id;
    const addr = { street: L.street, city: L.city, state: L.state, zip: L.zip, country: L.country };
    if (accId === "__new") {
      const a = saveRecord("accounts", { name: L.company || MODULES.leads.title(L), phone: L.phone, website: L.website, annualRevenue: L.annualRevenue, rating: L.rating, type: "Prospect", description: [byId("products", L.productId) ? `Product: ${byId("products", L.productId).name}` : "", L.trucks ? `Trucks: ${L.trucks}` : "", L.devices ? `Devices needed: ${L.devices}` : ""].filter(Boolean).join(" · "), owner, ...addr }, true, { createdMsg: `Created from lead conversion (${MODULES.leads.title(L)})` });
      accId = a.id;
    }
    const c = saveRecord("contacts", { nfd: L.nfd || "", leadStatus: L.leadStatus && L.leadStatus !== "Converted" ? L.leadStatus : "", lostReason: L.lostReason || "", ...(L.fullName ? splitName(L.fullName) : { firstName: L.firstName, lastName: L.lastName }), title: L.title, email: L.email, phone: L.phone, mobile: L.mobile, phones: L.phones || [], leadSource: L.leadSource, accountId: accId || "", owner, description: L.description, ...addr }, true, { createdMsg: "Converted from lead" });
    if (deal) {
      const name = deal.name || ((L.company || MODULES.leads.title(L)) + " – New Deal");
      saveRecord("deals", { name, amount: deal.amount, closingDate: deal.closingDate || addDays(todayStr(), 30), stage: deal.stage, accountId: accId || undefined, contactId: c.id, leadSource: L.leadSource, campaignId: L.campaignId, type: "New Business", owner }, true, { createdMsg: "Created from lead conversion" });
    }
    S.data.notes.filter(n => n.module === "leads" && n.recordId === id).forEach(n => Store.put("notes", { ...n, module: "contacts", recordId: c.id }));
    S.data.proformas.filter(p => p.leadId === id).forEach(p => Store.put("proformas", { ...p, accountId: p.accountId || accId, contactId: p.contactId || c.id, leadId: "" }));
    ["tasks", "meetings", "calls"].forEach(am => S.data[am].filter(r => r.relatedModule === "leads" && r.relatedId === id).forEach(r => Store.put(am, { ...r, relatedModule: "contacts", relatedId: c.id })));
    // marked Converted first: the database lets a non-Admin remove a lead only once it is converted
    Store.put("leads", { ...L, leadStatus: "Converted" });
    Store.del("leads", id);
    return c;
}
function quoteToInvoice(id) {
  const q = byId("quotes", id); if (!q || !guard()) return;
  if (!canCreate("invoices")) { toast("You don't have permission to create invoices.", true); return; }
  openForm("invoices", null, { subject: q.subject, quoteId: q.id, dealId: q.dealId, accountId: q.accountId, contactId: q.contactId, items: clone(q.items || []), taxPct: q.taxPct, noGst: !!q.noGst, adjustment: q.adjustment, discount: q.discount, discType: q.discType, terms: q.terms, owner: q.owner });
}
function dealOutcome(id) {
  const d = byId("deals", id); if (!d || !guard()) return;
  if (!canEdit("deals", d)) { toast("You don't have permission to update this deal.", true); return; }
  openModal(`<div class="mh"><h2>Close deal: ${esc(d.name)}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="fg"><div class="fi w"><label>Outcome</label><select id="doSt"><option>Closed Won</option><option>Closed Lost</option><option>Closed Lost to Competition</option></select></div>
    <div class="fi w"><label>Reason / comments (saved as a note)</label><textarea id="doWhy" placeholder="Why did this deal close this way?"></textarea></div></div></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="doGo">Close deal</button></div>`, "sm");
  $("#doGo").onclick = () => {
    const st = $("#doSt").value; const why = $("#doWhy").value.trim();
    saveRecord("deals", { ...clone(d), stage: st, closingDate: todayStr() }, false);
    if (why) Store.put("notes", { id: uid("not"), module: "deals", recordId: id, text: `${st}: ${why}`, by: S.me, at: nowStr() });
    closeModal(); toast(`Deal marked ${st}`);
  };
}

// ---------- CSV import / export
function csvEsc(v) { v = String(v ?? ""); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }
function parseCsv(text) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ""));
}
async function offerDownload(filename, text, mime) {
  let dl = null; try { dl = window.claude?.use ? await window.claude.use("downloads") : null; } catch (e) { dl = null; }
  if (dl) {
    try { await dl.save({ filename, data: new Blob([text], { type: mime }) }); return; }
    catch (e) { try { await dl.save({ filename, data: text }); return; } catch (e2) { if (e2 && /declin|cancel|abort/i.test(String(e2.code || e2.message))) return; } }
  }
  openModal(`<div class="mh"><h2>${esc(filename)}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><p class="hint" style="margin-top:0">Downloads aren't available in this view. Copy the contents below and paste them into a file or spreadsheet.</p><div class="fi"><textarea id="dlText" style="min-height:260px;font-family:ui-monospace,monospace;font-size:12px" readonly>${esc(text)}</textarea></div></div>
    <div class="mf"><button class="btn pri" id="dlCopy">${ic("copy")}Copy</button></div>`);
  $("#dlCopy").onclick = () => navigator.clipboard.writeText(text).then(() => toast("Copied"), () => { $("#dlText").select(); toast("Press Ctrl/Cmd+C to copy", true); });
}
// ---------- Invalid Leads: assign to a user (Admins, Managers and Marketing; the database enforces
// it and records who assigned and when, see migrations 0014, 0015 and 0021)
function assignInvalid(ids) {
  if (!guard() || !needRole(canAssignInvalid, "Only Marketing and Admins can assign invalid leads.")) return;
  const recs = ids.map(id => byId("invalidleads", id)).filter(r => r && !r.leadId); // moved ones are reassigned in Leads
  if (!recs.length) { toast("Already moved to Leads: reassign it from the Leads page", true); return; }
  const users = (S.settings.users || []).filter(u => roleOf(u) === "Sales Rep"); // active Sales Reps only
  const load = u => S.data.invalidleads.filter(r => r.owner === u).length;
  const cur = recs.length === 1 ? recs[0].owner || "" : "";
  openModal(`<div class="mh"><h2>Assign ${recs.length === 1 ? `“${esc(MODULES.invalidleads.title(recs[0]))}”` : `${recs.length} invalid leads`}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb"><div class="fi"><label for="aiUser">Assign to</label><select id="aiUser">
      <option value="">Choose a user…</option>
      ${users.map(u => `<option value="${esc(u)}" ${u === cur ? "selected" : ""}>${esc(u)} · ${esc((S.settings.roles || {})[u] || "")} · ${load(u)} assigned</option>`).join("")}
    </select></div><p class="hint">Only active Sales Reps are listed. Assigning moves the lead to Leads, owned by that rep; it leaves this queue. The database records who assigned it and when.</p></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="aiGo">Assign</button></div>`, "sm");
  $("#aiGo").onclick = () => {
    const v = $("#aiUser").value; if (!v) { toast("Choose a user", true); return; }
    const owner = v;
    // force: "Assigned To" is read-only on the form, so saveRecord's change check doesn't see it
    // (the database writes the "Assigned to …" history entry itself)
    // skipPerm: Marketing assigns without edit rights; assignInvalid checked canAssignInvalid above
    recs.forEach(r => { if ((r.owner || "") !== owner) saveRecord("invalidleads", { ...clone(r), owner }, false, { force: true, skipPerm: true }); });
    const st = lvState("invalidleads"); st.sel.clear();
    closeModal(); toast(`Moved ${recs.length} to Leads, assigned to ${owner}`); scheduleRender();
  };
}
function massUpdate(m, ownerOnly) {
  if (!guard()) return;
  const st = lvState(m); const M = MODULES[m];
  const fields = ownerOnly ? [M.fields.find(f => f.t === "owner")] : M.fields.filter(f => ["select", "stage", "owner", "lookup", "date", "text", "number", "currency", "bool"].includes(f.t) && !f.ro && !f.once && f.t !== "auto");
  openModal(`<div class="mh"><h2>${ownerOnly ? "Change owner" : "Mass update"} · ${st.sel.size} ${esc(M.label.toLowerCase())}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="fg"><div class="fi"><label>Field</label><select id="muF">${fields.map(f => `<option value="${f.k}">${esc(f.l)}</option>`).join("")}</select></div><div class="fi" id="muV"></div></div></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="muGo">Update</button></div>`, "sm");
  const lostBox = `<div id="muWhy" style="display:none;margin-top:10px"><label for="muLr">Lost Reason <span class="req">*</span></label><textarea id="muLr" placeholder="Why were these leads lost?"></textarea></div>`;
  const syncWhy = () => { const w = $("#muWhy"); if (w) w.style.display = $("#f_leadStatus")?.value === "Closed Lost" ? "" : "none"; };
  const draw = () => { const f = fieldOf(m, $("#muF").value); $("#muV").innerHTML = `<label>New value</label>${inputFor(f, f.t === "owner" ? S.me : "")}${m === "leads" && f.k === "leadStatus" ? lostBox : ""}`; $("#f_leadStatus")?.addEventListener("change", syncWhy); syncWhy(); };
  draw(); $("#muF").onchange = draw;
  $("#muGo").onclick = () => {
    const f = fieldOf(m, $("#muF").value); const v = readInput(f, $("#f_" + f.k));
    const lost = m === "leads" && f.k === "leadStatus" ? (v === "Closed Lost" ? $("#muLr").value.trim() : "") : null;
    if (lost === "" && v === "Closed Lost") { toast("Enter the Lost Reason", true); $("#muLr").focus(); return; }
    [...st.sel].forEach(id => { const r = byId(m, id); if (r) saveRecord(m, { ...clone(r), [f.k]: v, ...(lost !== null ? { lostReason: lost } : {}) }, false); });
    closeModal(); toast(`Updated ${st.sel.size} records`); st.sel.clear(); scheduleRender();
  };
}

// ---------- global search
function searchAll(q) {
  q = q.trim().toLowerCase(); if (q.length < 2) return [];
  const out = [];
  for (const m of MOD_KEYS) {
    if (!canOpen(m)) continue;
    const M = MODULES[m]; const hits = [];
    for (const r of vis(m)) {
      const hay = [M.title(r), r.email, r.phone, r.mobile, r.company, r.number, r.code, lookupName("accounts", r.accountId)].filter(Boolean).join(" ").toLowerCase();
      if (hay.includes(q)) hits.push(r); if (hits.length >= 5) break;
    }
    if (hits.length) out.push([m, hits]);
  }
  return out;
}
let searchSel = 0;
function renderSearch() {
  const q = $("#gsearch").value; const box = $("#sres"); const res = searchAll(q);
  if (q.trim().length < 2) { box.hidden = true; return; }
  let i = 0;
  box.innerHTML = res.length ? res.map(([m, hits]) => `<div class="sgrp">${esc(MODULES[m].label)}</div>${hits.map(r => `<a data-open="${m}:${r.id}" class="${i++ === searchSel ? "hl" : ""}">${avatar(MODULES[m].title(r))}<span><div>${esc(MODULES[m].title(r))}</div><div class="sub">${esc(MODULES[m].sub(r))}</div></span></a>`).join("")}`).join("")
    : `<div class="empty" style="padding:22px">No matches for “${esc(q)}”</div>`;
  box.hidden = false;
}

// ---------- event wiring
const ACT = {
  remTab: el => { S.remTab = el.dataset.v; S.remPage = 0; scheduleRender(); },
  remPage: el => { S.remPage = Math.max(0, +el.dataset.v); scheduleRender(); },
  closeModal: () => closeModal(),
  create: el => openForm(el.dataset.m),
  edit: el => openForm(el.dataset.m, byId(el.dataset.m, el.dataset.id)),
  dealMode: el => { S.dealMode = el.dataset.v; scheduleRender(); },
  actTab: el => { S.actTab = el.dataset.v; S.detail = null; scheduleRender(); },
  calendar: () => { S.actTab = "calendar"; go("activities"); },
  calNav: el => { const d = +el.dataset.d; if (!d) S.calMonth = null; else { const [y, mo] = (S.calMonth || todayStr().slice(0, 7)).split("-").map(Number); const n = new Date(y, mo - 1 + d, 1); S.calMonth = `${n.getFullYear()}-${pad(n.getMonth() + 1)}`; } scheduleRender(); },
  sort: el => { const st = lvState(el.dataset.m); st.sort = st.sort[0] === el.dataset.k ? [el.dataset.k, -st.sort[1]] : [el.dataset.k, ["date", "datetime"].includes(fieldOf(el.dataset.m, el.dataset.k)?.t) ? -1 : 1]; scheduleRender(); },
  page: el => { const st = lvState(el.dataset.m); st.page = Math.max(0, st.page + +el.dataset.d); scheduleRender(); },
  clearFlt: el => { const st = lvState(el.dataset.m); st.flt = {}; st.date = null; st.nfd = null; st.openFlt = null; st.page = 0; scheduleRender(); },
  viewOpen: el => { const m = el.dataset.m || null; S.viewOpen = S.viewOpen === m ? null : m; scheduleRender(); },
  pickView: el => { const st = lvState(el.dataset.m); st.view = el.dataset.v; st.page = 0; st.sel.clear(); S.viewOpen = null; scheduleRender(); },
  fltOpen: el => { const st = lvState(el.dataset.m); const k = el.dataset.k || null; st.openFlt = st.openFlt === k ? null : k; scheduleRender(); },
  fltNfd: el => { const st = lvState(el.dataset.m); const v = el.dataset.v; st.nfd = v ? { ...(st.nfd || {}), p: v } : null; if (v) { st.sort = ["nfd", -1]; st.view = "all"; } if (v !== "custom") st.openFlt = null; st.page = 0; st.sel.clear(); scheduleRender(); },
  fltDate: el => { const st = lvState(el.dataset.m); const v = el.dataset.v; st.date = v ? { ...(st.date || {}), p: v } : null; if (v !== "custom") st.openFlt = null; st.page = 0; st.sel.clear(); scheduleRender(); },
  clearSel: el => { lvState(el.dataset.m).sel.clear(); scheduleRender(); },
  massDelete: el => { const m = el.dataset.m; const st = lvState(m); if (!guard()) return; if (!canDelete(m)) { toast("You don't have permission to delete records.", true); return; } confirmBox(`Delete ${st.sel.size} ${MODULES[m].label.toLowerCase()}?`, "This permanently removes the selected records and their notes.", () => { [...st.sel].forEach(id => deleteRecord(m, id)); toast(`Deleted ${st.sel.size} records`); st.sel.clear(); }); },
  massUpdate: el => { if (!canEdit(el.dataset.m, null)) { toast("You don't have permission to edit these records.", true); return; } massUpdate(el.dataset.m); },
  massOwner: el => { if (!canEdit(el.dataset.m, null)) { toast("You don't have permission to edit these records.", true); return; } massUpdate(el.dataset.m, true); },
  exportCsv: el => { const m = el.dataset.m; if (!canExportMod(m)) return; const st = lvState(m); const rows = el.dataset.sel ? S.data[m].filter(r => st.sel.has(r.id)) : listRows(m); exportRows(m, rows, "xlsx"); },
  importCsv: el => importCsv(el.dataset.m),
  moduleMenu: el => { const m = el.dataset.m; showMenu(el, [...(DOC_MODS.includes(m) || noCreate(m) || !canImportMod(m) ? [] : [{ label: `Bulk import ${MODULES[m].label} (Excel / CSV)`, icon: "upload", fn: () => bulkImport(m) }]), ...(canExportMod(m) ? [{ label: "Export this view to Excel", icon: "download", fn: () => exportRows(m, listRows(m), "xlsx") }, "-"] : []), { label: "Select all in view", icon: "check", fn: () => { const st = lvState(m); listRows(m).forEach(r => st.sel.add(r.id)); if (m === "deals") S.dealMode = "list"; scheduleRender(); } }]); },
  createMenu: el => showMenu(el, [...MOD_KEYS.filter(m => !noCreate(m) && canOpen(m) && canCreate(m)).map(m => ({ label: MODULES[m].one, icon: MODULES[m].icon, fn: () => openForm(m) }))]),
  recMenu: el => {
    const m = el.dataset.m, id = el.dataset.id; const r = byId(m, id);
    const items = [];
    if (canCreate(m) && !noCreate(m)) items.push({ label: "Clone", icon: "copy", fn: () => { const c = clone(r); delete c.id; delete c.number; delete c.timeline; if (c.name) c.name += " (copy)"; else if (c.subject) c.subject += " (copy)"; openForm(m, null, c); } });
    if (canEdit(m, r)) items.push({ label: "Edit", icon: "edit", fn: () => openForm(m, r) });
    if (canDelete(m, r)) {
      if (items.length) items.push("-");
      items.push({ label: "Delete", icon: "trash", fn: () => { if (!guard()) return; confirmBox(`Delete this ${MODULES[m].one.toLowerCase()}?`, `“${esc(MODULES[m].title(r))}” and its notes will be permanently removed.`, () => { deleteRecord(m, id); S.detail = null; toast(`${MODULES[m].one} deleted`); scheduleRender(); }); } });
    }
    showMenu(el, items.length ? items : [{ label: "No actions available", icon: "lock", fn: () => { } }]);
  },
  dtab: el => { S.detail.tab = el.dataset.v; scheduleRender(); },
  jump: el => { if (S.detail.tab !== "overview") { S.detail.tab = "overview"; render(); } $("#" + el.dataset.v)?.scrollIntoView({ behavior: "smooth", block: "start" }); },
  relNew: el => {
    const child = el.dataset.child, pm = el.dataset.pm, id = el.dataset.id; const pre = { __stay: 1 };
    if (MODULES[child].activity) { pre.relatedModule = pm; pre.relatedId = id; }
    else { pre[REL_KEY[pm]] = id; const p = byId(pm, id); if (pm === "deals") { pre.accountId = p.accountId; pre.contactId = p.contactId; } if (pm === "contacts") pre.accountId = p.accountId; if (child === "deals" && pm === "campaigns") pre.campaignId = id; }
    openForm(child, null, pre);
  },
  addNote: el => { const t = $("#noteText").value.trim(); if (!t) { $("#noteText").focus(); return; } if (!guard()) return; $("#noteText").value = ""; setNoteDraft(el.dataset.m, el.dataset.id, ""); Store.put("notes", { id: uid("not"), module: el.dataset.m, recordId: el.dataset.id, text: t, by: S.me, at: nowStr() }); toast("Note added"); },
  editNote: el => openEditNoteModal(el.dataset.id),
  delNote: el => { if (!guard() || !isAdmin()) { toast("Only an Admin can delete notes.", true); return; } confirmBox("Delete note?", "This note will be permanently removed.", () => Store.del("notes", el.dataset.id)); },
  convertLead: el => convertLead(el.dataset.id),
  saveLeadInfo: el => saveLeadInfo(el.dataset.id, el.dataset.m || "leads"),
  discardLeadInfo: el => { delete leadDrafts[el.dataset.id]; setNoteDraft(el.dataset.m || "leads", el.dataset.id, ""); scheduleRender(); },
  quoteToInvoice: el => quoteToInvoice(el.dataset.id),
  markPaid: el => { const r = byId("invoices", el.dataset.id); if (!guard() || !(canEdit("invoices", r) || canEditSub("invoices.payments"))) { toast("You don't have permission to update invoices.", true); return; } saveRecord("invoices", { ...clone(r), status: "Paid" }, false); toast("Invoice marked as paid"); },
  completeTask: el => { const r = byId("tasks", el.dataset.id); if (!guard() || !canEdit("tasks", r)) { toast("You don't have permission to update tasks.", true); return; } saveRecord("tasks", { ...clone(r), status: "Completed" }, false); toast("Task completed"); },
  setStage: el => { const r = byId("deals", el.dataset.id); if (r.stage === el.dataset.v) return; if (!guard() || !canEdit("deals", r)) { toast("You don't have permission to update deals.", true); return; } saveRecord("deals", { ...clone(r), stage: el.dataset.v }, false); toast(`Stage set to ${el.dataset.v}`); },
  dealOutcome: el => dealOutcome(el.dataset.id),
  pickReport: el => { S.report = el.dataset.v; scheduleRender(); },
  newReport: () => reportForm(),
  editReport: el => reportForm(byId("reports", el.dataset.v)),
  delReport: el => { const rp = byId("reports", el.dataset.v); if (!guard() || !canDeleteSub("reports.custom") || (!isManagerUp() && rp && rp.owner !== S.me)) { toast("You don't have permission to delete reports.", true); return; } confirmBox("Delete report?", "This saved report will be removed.", () => { Store.del("reports", el.dataset.v); S.report = "b_pipeline"; }); },
  exportReport: el => { const rp = [...BUILTIN_REPORTS, ...S.data.reports].find(r => r.id === el.dataset.v); const res = runReport(rp); offerDownload(`${rp.name.replace(/[^\w]+/g, "-")}.csv`, [[groupLabel(rp), "Records", measureLabel(rp)].map(csvEsc).join(","), ...res.rows.map(([k, v, n]) => [monthLabel(k), n, v].map(csvEsc).join(","))].join("\r\n"), "text/csv"); },
  newWf: () => wfForm(),
  editWf: el => wfForm(byId("workflows", el.dataset.id)),
  delWf: el => { if (!guard() || !canDeleteSub("automation.workflows")) { toast("You don't have permission to delete workflow rules.", true); return; } confirmBox("Delete workflow rule?", "The rule will stop running and be removed.", () => Store.del("workflows", el.dataset.id)); },
  saveCo: () => { if (!guard()) return; S.settings.company = $("#setCo").value.trim(); S.settings.currency = $("#setCur").value; Store.saveSettings(); toast("Settings saved"); },
  addUser: () => { if (!guard()) return; const n = $("#newUser").value.trim(); if (!n) return; if ((S.settings.users || []).includes(n)) { toast("That user already exists", true); return; } S.settings.users = [...(S.settings.users || []), n]; Store.saveSettings(); toast("User added"); },
  delUser: el => { if (!guard()) return; const u = el.dataset.v; confirmBox(`Remove ${u}?`, "Their records keep their owner name; they just won't appear in owner lists.", () => { S.settings.users = S.settings.users.filter(x => x !== u); if (S.me === u) { S.me = S.settings.users[0]; } Store.saveSettings(); }, "Remove"); },
  backup: () => { const out = { exportedAt: nowStr(), settings: S.settings }; COLLECTIONS.forEach(c => out[c] = S.data[c]); offerDownload(`crm-backup-${todayStr()}.json`, JSON.stringify(out, null, 1), "application/json"); },
  exportAll: el => showMenu(el, MOD_KEYS.filter(m => canOpen(m) && canExportMod(m)).map(m => ({ label: MODULES[m].label, icon: MODULES[m].icon, fn: () => exportRows(m, vis(m), "xlsx") }))),
  menu: () => $("#app").classList.toggle("open"),
};
const CHANGE = {
  fltNfdFrom: el => { const st = lvState(el.dataset.m); st.nfd = { ...(st.nfd || {}), p: "custom", from: el.value }; st.page = 0; scheduleRender(); },
  fltNfdTo: el => { const st = lvState(el.dataset.m); st.nfd = { ...(st.nfd || {}), p: "custom", to: el.value }; st.page = 0; scheduleRender(); },
  fltDateFrom: el => { const st = lvState(el.dataset.m); st.date = { ...(st.date || {}), p: "custom", from: el.value }; st.page = 0; scheduleRender(); },
  fltDateTo: el => { const st = lvState(el.dataset.m); st.date = { ...(st.date || {}), p: "custom", to: el.value }; st.page = 0; scheduleRender(); },
  setView: el => { const st = lvState(el.dataset.m); st.view = el.value; st.page = 0; st.sel.clear(); scheduleRender(); },
  flt: el => { const st = lvState(el.dataset.m); const set = st.flt[el.dataset.k] || (st.flt[el.dataset.k] = new Set()); el.checked ? set.add(el.value) : set.delete(el.value); st.page = 0; scheduleRender(); },
  selRow: el => { const st = lvState(el.dataset.m); el.checked ? st.sel.add(el.dataset.id) : st.sel.delete(el.dataset.id); scheduleRender(); },
  selAll: el => { const m = el.dataset.m; const st = lvState(m); const rows = listRows(m).slice(st.page * 25, st.page * 25 + 25); rows.filter(r => !r._m).forEach(r => el.checked ? st.sel.add(r.id) : st.sel.delete(r.id)); scheduleRender(); },
  doneTask: el => { const r = byId("tasks", el.dataset.id); if (r) { if (!guard() || !canEdit("tasks", r)) { el.checked = false; toast("You don't have permission to update tasks.", true); return; } saveRecord("tasks", { ...clone(r), status: "Completed" }, false); toast("Task completed"); } },
  wfToggle: el => { const w = byId("workflows", el.dataset.id); if (!guard() || !canEditAuto() || !canEditSub("automation.workflows")) { el.checked = !el.checked; toast("You don't have permission to change workflow rules.", true); return; } Store.put("workflows", { ...clone(w), active: el.checked, updatedAt: nowStr() }); toast(el.checked ? "Rule activated" : "Rule deactivated"); },
};

function wire() {
  document.addEventListener("click", e => {
    const tel = e.target.closest?.('a[href^="tel:"]'); // dialling a number opens the 24h note-edit window for that record
    if (tel) {
      const row = tel.closest("tr[data-row]");
      if (row) { const [m, id] = row.dataset.row.split(":"); if (m && id) { markCallDial(m, id); scheduleRender(); } }
      else if (S.detail) { markCallDial(S.detail.m, S.detail.id); scheduleRender(); }
    }
    const ov = e.target.closest("[data-ovclose]"); if (ov && e.target === ov) { closeModal(); return; }
    const goEl = e.target.closest("[data-go]"); if (goEl) { e.preventDefault(); go(goEl.dataset.go); return; }
    const ie = e.target.closest("[data-ie]"); if (ie && !e.target.closest("a")) { startInlineEdit(ie); return; }
    const a = e.target.closest("[data-act]"); if (a && ACT[a.dataset.act]) { e.preventDefault(); ACT[a.dataset.act](a, e); return; }
    const op = e.target.closest("[data-open]"); if (op) { e.preventDefault(); const [m, id] = op.dataset.open.split(":"); if (!$("#modal").hidden) closeModal(); $("#sres").hidden = true; $("#gsearch").value = ""; openRecord(m, id); return; }
    // a click anywhere on a list row opens that record (checkbox, buttons and links keep their own job; selecting text does not open)
    const row = e.target.closest("tr[data-row]");
    if (row && !e.target.closest("td.cb, input, select, textarea, button, label, a") && !String(getSelection() || "").trim()) { const [m, id] = row.dataset.row.split(":"); if (byId(m, id)) { openRecord(m, id); return; } }
    if (!e.target.closest(".search")) $("#sres").hidden = true;
  });
  document.addEventListener("change", e => { const el = e.target.closest("[data-change]"); if (el && CHANGE[el.dataset.change]) CHANGE[el.dataset.change](el, e); });
  let qT;
  document.addEventListener("input", e => {
    const el = e.target;
    if (el.dataset.input === "remq") { S.remQ = el.value; S.remPage = 0; clearTimeout(qT); qT = setTimeout(scheduleRender, 120); }
    if (el.dataset.input === "lvq") { const st = lvState(el.dataset.m); st.q = el.value; st.page = 0; clearTimeout(qT); qT = setTimeout(scheduleRender, 120); }
  });
  $("#gsearch").addEventListener("input", () => { searchSel = 0; renderSearch(); });
  $("#gsearch").addEventListener("focus", renderSearch);
  $("#gsearch").addEventListener("keydown", e => {
    const links = $$("#sres a[data-open]");
    if (e.key === "ArrowDown") { e.preventDefault(); searchSel = Math.min(links.length - 1, searchSel + 1); renderSearch(); }
    if (e.key === "ArrowUp") { e.preventDefault(); searchSel = Math.max(0, searchSel - 1); renderSearch(); }
    if (e.key === "Enter" && links[searchSel]) links[searchSel].click();
    if (e.key === "Escape") { $("#sres").hidden = true; e.target.blur(); }
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !$("#modal").hidden) closeModal();
    if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $("#gsearch").focus(); }
  });
  $("#meSel").addEventListener("change", e => { S.me = e.target.value; try { localStorage.setItem("hex.me", S.me); } catch (x) { } scheduleRender(); toast(`Working as ${S.me}`); });
  // kanban drag & drop
  document.addEventListener("dragstart", e => { const c = e.target.closest?.("[data-drag]"); if (!c) return; e.dataTransfer.setData("text/plain", c.dataset.drag); e.dataTransfer.effectAllowed = "move"; c.classList.add("drag"); });
  document.addEventListener("dragend", e => { e.target.closest?.("[data-drag]")?.classList.remove("drag"); $$(".kcol.over").forEach(x => x.classList.remove("over")); });
  document.addEventListener("dragover", e => { const col = e.target.closest?.("[data-drop]"); if (!col) return; e.preventDefault(); $$(".kcol.over").forEach(x => x !== col && x.classList.remove("over")); col.classList.add("over"); });
  document.addEventListener("drop", e => {
    const col = e.target.closest?.("[data-drop]"); if (!col) return; e.preventDefault();
    const [bm, bk] = (col.closest("[data-board]")?.dataset.board || "deals:stage").split(":");
    const id = e.dataTransfer.getData("text/plain"); const r = byId(bm, id); const st = col.dataset.drop;
    if (r && r[bk] !== st) { if (!canEdit(bm, r)) { toast("You don't have permission to change this record.", true); return; } if (bm === "leads" && bk === "leadStatus") { setField(bm, id, bk, st); return; } saveRecord(bm, { ...clone(r), [bk]: st }, false); toast(`Moved to ${st}`); }
  });
  window.addEventListener("hashchange", () => { const h = location.hash.slice(1); if (h && (MODULES[h] || ["home", "activities", "reports", "automation", "settings", "templates", "forecasts", "reminders"].includes(h)) && h !== S.route) go(h); });
}
function afterRender() {
  $$('.permChk[data-indet="1"]').forEach(el => { el.indeterminate = true; });
  const showDirty = () => document.querySelector("#leadSaveBar .liDirty")?.removeAttribute("hidden");
  for (const li of $$(".leadEdit")) {
    const id = li.dataset.id;
    const onEdit = e => {
      const k = e.target.dataset.k; const f = k && fieldOf(li.dataset.m || "leads", k); if (!f) return;
      (leadDrafts[id] ??= {})[k] = readInput(f, e.target);
      if (k === "leadStatus") { const box = document.querySelector('[data-lf="lostReason"]'); if (box) box.style.display = e.target.value === "Closed Lost" ? "" : "none"; }
      showDirty();
    };
    li.addEventListener("input", onEdit); li.addEventListener("change", onEdit);
  }
  const nt = document.getElementById("noteText");
  if (nt && nt.dataset.note) { const [nm, nid] = nt.dataset.note.split(":"); nt.addEventListener("input", () => { setNoteDraft(nm, nid, nt.value); if (["leads", "contacts"].includes(nm)) showDirty(); }); }
  const el = S.route === "home" && !S.detail ? document.getElementById("leadActivity") : null;
  mountLeadActivity(el, el ? leadActivityProps() : null);
}

// ---------- lead activity & performance (Home, under the dashboard)
// "Attended" = something this person did on a lead: a status or field change in the lead's
// timeline, a call attempt, a note or an email (notes). Creating/importing a lead and handing it
// to someone (owner change) don't count. A lead counts once per date; on different dates, once each.
const LA_SKIP = /^(Record created|Lead Owner changed)/;
const LA_COLORS = { "Not Contacted": "#8aa4d6", Prospecting: "#c77700", Engaged: "#4f7be0", Qualified: "#1f9d61", "Negotiation/Proposal Sent": "#7b4dd6", "Closed Won": "#0f7b4a", "Closed Lost": "#d23f3f", Junk: "#8a8f99", Converted: "#0e8f8f" };
const LA_SPARE = ["#a3134f", "#e08a00", "#2f6fb0", "#5aa36a", "#b05a9e", "#6d7a8c", "#c0563a", "#3a9aa0"];
const LA_ALL_USERS = "__all";
function leadActivityData(user, days, fromDate = "", toDate = "") {
  const today = todayStr();
  let since = "", until = today;
  if (days === -1) {
    let a = fromDate || "", b = toDate || today;
    if (a && b && a > b) [a, b] = [b, a];
    since = a; until = b || today;
  } else if (days > 0) {
    since = addDays(today, -(days - 1));
  }
  const isAll = user === LA_ALL_USERS;
  const leads = vis("leads"); const byLead = new Map(leads.map(r => [r.id, r]));
  const todayLeadsCount = leads.filter(r => String(r.createdAt || r.leadCreatedAt || "").slice(0, 10) === today).length;
  const assignedCount = leads.filter(r => {
    if (isAll ? !r.owner : r.owner !== user) return false;
    if (days === 0) return true;
    const d = String(leadAssignDate(r) || "").slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(d) && (!since || d >= since) && (!until || d <= until);
  }).length;
  const perDay = new Map(); // date → Set(lead id)
  const hit = (id, at) => { const d = String(at || "").slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || (since && d < since) || (until && d > until)) return; let set = perDay.get(d); if (!set) perDay.set(d, (set = new Set())); set.add(id); };
  for (const r of leads) for (const t of r.timeline || []) if (t && (isAll ? !!t.by : t.by === user) && !LA_SKIP.test(String(t.msg || ""))) hit(r.id, t.at);
  for (const n of S.data.notes || []) if (n.module === "leads" && (isAll ? !!n.by : n.by === user) && byLead.has(n.recordId)) hit(n.recordId, n.at);
  const attended = new Set(); perDay.forEach(set => set.forEach(id => attended.add(id)));
  const statusOf = r => r.leadStatus || "Not Contacted";
  const counts = new Map(); attended.forEach(id => { const s = statusOf(byLead.get(id)); counts.set(s, (counts.get(s) || 0) + 1); });
  const order = s => { const i = LEAD_STATUSES.indexOf(s); return i < 0 ? 99 : i; };
  let spare = 0;
  const statuses = [...counts].sort((a, b) => order(a[0]) - order(b[0]) || b[1] - a[1]).map(([status, count]) => ({ status, count, color: LA_COLORS[status] || LA_SPARE[spare++ % LA_SPARE.length] }));
  const lab = d => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
  // chart: every day in the period (zeros included up to 120 days); "All time" shows only days with activity
  let chart;
  if (days === -1 && /^\d{4}-\d{2}-\d{2}$/.test(since) && /^\d{4}-\d{2}-\d{2}$/.test(until)) {
    const span = dayDiff(until, since) + 1;
    if (span >= 1 && span <= 120) {
      chart = [];
      for (let i = 0; i < span; i++) {
        const d = addDays(since, i);
        chart.push({ label: span > 31 ? lab(d) : lab(d).slice(0, 5), count: perDay.get(d)?.size || 0 });
      }
    } else {
      chart = [...perDay].sort((a, b) => a[0].localeCompare(b[0])).map(([date, set]) => ({ label: lab(date), count: set.size }));
      if (!chart.length) chart = [{ label: lab(until), count: 0 }];
    }
  } else if (days > 0) {
    chart = [];
    for (let i = days - 1; i >= 0; i--) { const d = addDays(todayStr(), -i); chart.push({ label: lab(d).slice(0, 5), count: perDay.get(d)?.size || 0 }); }
  } else {
    chart = [...perDay].sort((a, b) => a[0].localeCompare(b[0])).map(([date, set]) => ({ label: lab(date), count: set.size }));
    if (!chart.length) chart = [{ label: lab(today), count: 0 }];
  }
  let totalTouches = 0; perDay.forEach(set => { totalTouches += set.size; });
  return { allLeadsCount: leads.length, todayLeadsCount, assignedCount, totalLeads: attended.size, totalTouches, activeDays: perDay.size, statuses, chart };
}
function leadActivityProps() {
  const users = isManagerUp() ? [LA_ALL_USERS, ...new Set([S.me, ...(S.settings.users || [])])] : [S.me]; // a Sales Rep sees only their own
  if (!users.includes(S.laUser)) S.laUser = S.me;
  if (S.laDays == null) S.laDays = 30;
  return {
    user: S.laUser, users, days: S.laDays, fromDate: S.laFrom || "", toDate: S.laTo || "",
    ...leadActivityData(S.laUser, S.laDays, S.laFrom || "", S.laTo || ""),
    onUser: u => { S.laUser = u; scheduleRender(); },
    onDays: d => {
      S.laDays = d;
      if (d === -1 && (!S.laFrom || !S.laTo)) { S.laFrom = S.laFrom || addDays(todayStr(), -6); S.laTo = S.laTo || todayStr(); }
      scheduleRender();
    },
    onFromDate: v => { S.laFrom = v; scheduleRender(); },
    onToDate: v => { S.laTo = v; scheduleRender(); },
  };
}

// ---------- boot
async function boot() {
  wire();
  // the signed-in person from the first frame: before the settings load, the placeholder "Me" counted as Admin
  if (window.HEX_USER) S.me = window.HEX_USER.name;
  const h = location.hash.slice(1);
  if (h && (MODULES[h] || ["home", "activities", "reports", "automation", "settings", "templates", "forecasts", "reminders"].includes(h))) S.route = h;
  if (["tasks", "meetings", "calls"].includes(S.route)) { S.actTab = S.route; S.route = "activities"; }
  render();
  let db = null;
  if (window.claude && typeof window.claude.use === "function") {
    try { db = await window.claude.use("db"); } catch (e) { db = null; }
  }
  if (db) {
    connectDb(db); checkAssets();
    try {
      const user = await window.claude.use("user");
      if (user) { const can = await user.can("data.write"); if (can === false) { S.readOnly = true; renderBanner(); } }
    } catch (e) { }
  } else startDemo();
}


/* QR Code encoder — Copyright (c) 2009 Kazuhiko Arase, MIT license (http://www.opensource.org/licenses/mit-license.php).
   "QR Code" is a registered trademark of DENSO WAVE INCORPORATED. Bundled for UPI payment QR codes on invoices. */
const QRLib = (function () {
  const __defs = {}, __cache = {};
  function __req(n) { n = n.replace('./', ''); if (__cache[n]) return __cache[n].exports; const module = { exports: {} }; __cache[n] = module; __defs[n](module, module.exports, __req); return module.exports; }
  __defs['QRMode'] = function (module, exports, require) {
module.exports = {
    MODE_NUMBER :       1 << 0,
    MODE_ALPHA_NUM :    1 << 1,
    MODE_8BIT_BYTE :    1 << 2,
    MODE_KANJI :        1 << 3
};

  };
  __defs['QRErrorCorrectLevel'] = function (module, exports, require) {
module.exports = {
	L : 1,
	M : 0,
	Q : 3,
	H : 2
};


  };
  __defs['QRMaskPattern'] = function (module, exports, require) {
module.exports = {
	PATTERN000 : 0,
	PATTERN001 : 1,
	PATTERN010 : 2,
	PATTERN011 : 3,
	PATTERN100 : 4,
	PATTERN101 : 5,
	PATTERN110 : 6,
	PATTERN111 : 7
};

  };
  __defs['QRMath'] = function (module, exports, require) {
var QRMath = {

	glog : function(n) {
	
		if (n < 1) {
			throw new Error("glog(" + n + ")");
		}
		
		return QRMath.LOG_TABLE[n];
	},
	
	gexp : function(n) {
	
		while (n < 0) {
			n += 255;
		}
	
		while (n >= 256) {
			n -= 255;
		}
	
		return QRMath.EXP_TABLE[n];
	},
	
	EXP_TABLE : new Array(256),
	
	LOG_TABLE : new Array(256)

};
	
for (var i = 0; i < 8; i++) {
	QRMath.EXP_TABLE[i] = 1 << i;
}
for (var i = 8; i < 256; i++) {
	QRMath.EXP_TABLE[i] = QRMath.EXP_TABLE[i - 4]
		^ QRMath.EXP_TABLE[i - 5]
		^ QRMath.EXP_TABLE[i - 6]
		^ QRMath.EXP_TABLE[i - 8];
}
for (var i = 0; i < 255; i++) {
	QRMath.LOG_TABLE[QRMath.EXP_TABLE[i] ] = i;
}

module.exports = QRMath;

  };
  __defs['QRPolynomial'] = function (module, exports, require) {
var QRMath = require('./QRMath');

function QRPolynomial(num, shift) {
	if (num.length === undefined) {
		throw new Error(num.length + "/" + shift);
	}

	var offset = 0;

	while (offset < num.length && num[offset] === 0) {
		offset++;
	}

	this.num = new Array(num.length - offset + shift);
	for (var i = 0; i < num.length - offset; i++) {
		this.num[i] = num[i + offset];
	}
}

QRPolynomial.prototype = {

	get : function(index) {
		return this.num[index];
	},
	
	getLength : function() {
		return this.num.length;
	},
	
	multiply : function(e) {
	
		var num = new Array(this.getLength() + e.getLength() - 1);
	
		for (var i = 0; i < this.getLength(); i++) {
			for (var j = 0; j < e.getLength(); j++) {
				num[i + j] ^= QRMath.gexp(QRMath.glog(this.get(i) ) + QRMath.glog(e.get(j) ) );
			}
		}
	
		return new QRPolynomial(num, 0);
	},
	
	mod : function(e) {
	
		if (this.getLength() - e.getLength() < 0) {
			return this;
		}
	
		var ratio = QRMath.glog(this.get(0) ) - QRMath.glog(e.get(0) );
	
		var num = new Array(this.getLength() );
		
		for (var i = 0; i < this.getLength(); i++) {
			num[i] = this.get(i);
		}
		
		for (var x = 0; x < e.getLength(); x++) {
			num[x] ^= QRMath.gexp(QRMath.glog(e.get(x) ) + ratio);
		}
	
		// recursive call
		return new QRPolynomial(num, 0).mod(e);
	}
};

module.exports = QRPolynomial;

  };
  __defs['QR8bitByte'] = function (module, exports, require) {
var QRMode = require('./QRMode');

function QR8bitByte(data) {
	this.mode = QRMode.MODE_8BIT_BYTE;
	this.data = data;
}

QR8bitByte.prototype = {

	getLength : function() {
		return this.data.length;
	},
	
	write : function(buffer) {
		for (var i = 0; i < this.data.length; i++) {
			// not JIS ...
			buffer.put(this.data.charCodeAt(i), 8);
		}
	}
};

module.exports = QR8bitByte;

  };
  __defs['QRBitBuffer'] = function (module, exports, require) {
function QRBitBuffer() {
	this.buffer = [];
	this.length = 0;
}

QRBitBuffer.prototype = {

	get : function(index) {
		var bufIndex = Math.floor(index / 8);
		return ( (this.buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
	},
	
	put : function(num, length) {
		for (var i = 0; i < length; i++) {
			this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
		}
	},
	
	getLengthInBits : function() {
		return this.length;
	},
	
	putBit : function(bit) {
	
		var bufIndex = Math.floor(this.length / 8);
		if (this.buffer.length <= bufIndex) {
			this.buffer.push(0);
		}
	
		if (bit) {
			this.buffer[bufIndex] |= (0x80 >>> (this.length % 8) );
		}
	
		this.length++;
	}
};

module.exports = QRBitBuffer;

  };
  __defs['QRRSBlock'] = function (module, exports, require) {
var QRErrorCorrectLevel = require('./QRErrorCorrectLevel');

function QRRSBlock(totalCount, dataCount) {
	this.totalCount = totalCount;
	this.dataCount  = dataCount;
}

QRRSBlock.RS_BLOCK_TABLE = [

	// L
	// M
	// Q
	// H

	// 1
	[1, 26, 19],
	[1, 26, 16],
	[1, 26, 13],
	[1, 26, 9],
	
	// 2
	[1, 44, 34],
	[1, 44, 28],
	[1, 44, 22],
	[1, 44, 16],

	// 3
	[1, 70, 55],
	[1, 70, 44],
	[2, 35, 17],
	[2, 35, 13],

	// 4		
	[1, 100, 80],
	[2, 50, 32],
	[2, 50, 24],
	[4, 25, 9],
	
	// 5
	[1, 134, 108],
	[2, 67, 43],
	[2, 33, 15, 2, 34, 16],
	[2, 33, 11, 2, 34, 12],
	
	// 6
	[2, 86, 68],
	[4, 43, 27],
	[4, 43, 19],
	[4, 43, 15],
	
	// 7		
	[2, 98, 78],
	[4, 49, 31],
	[2, 32, 14, 4, 33, 15],
	[4, 39, 13, 1, 40, 14],
	
	// 8
	[2, 121, 97],
	[2, 60, 38, 2, 61, 39],
	[4, 40, 18, 2, 41, 19],
	[4, 40, 14, 2, 41, 15],
	
	// 9
	[2, 146, 116],
	[3, 58, 36, 2, 59, 37],
	[4, 36, 16, 4, 37, 17],
	[4, 36, 12, 4, 37, 13],
	
	// 10		
	[2, 86, 68, 2, 87, 69],
	[4, 69, 43, 1, 70, 44],
	[6, 43, 19, 2, 44, 20],
	[6, 43, 15, 2, 44, 16],

	// 11
	[4, 101, 81],
	[1, 80, 50, 4, 81, 51],
	[4, 50, 22, 4, 51, 23],
	[3, 36, 12, 8, 37, 13],

	// 12
	[2, 116, 92, 2, 117, 93],
	[6, 58, 36, 2, 59, 37],
	[4, 46, 20, 6, 47, 21],
	[7, 42, 14, 4, 43, 15],

	// 13
	[4, 133, 107],
	[8, 59, 37, 1, 60, 38],
	[8, 44, 20, 4, 45, 21],
	[12, 33, 11, 4, 34, 12],

	// 14
	[3, 145, 115, 1, 146, 116],
	[4, 64, 40, 5, 65, 41],
	[11, 36, 16, 5, 37, 17],
	[11, 36, 12, 5, 37, 13],

	// 15
	[5, 109, 87, 1, 110, 88],
	[5, 65, 41, 5, 66, 42],
	[5, 54, 24, 7, 55, 25],
	[11, 36, 12],

	// 16
	[5, 122, 98, 1, 123, 99],
	[7, 73, 45, 3, 74, 46],
	[15, 43, 19, 2, 44, 20],
	[3, 45, 15, 13, 46, 16],

	// 17
	[1, 135, 107, 5, 136, 108],
	[10, 74, 46, 1, 75, 47],
	[1, 50, 22, 15, 51, 23],
	[2, 42, 14, 17, 43, 15],

	// 18
	[5, 150, 120, 1, 151, 121],
	[9, 69, 43, 4, 70, 44],
	[17, 50, 22, 1, 51, 23],
	[2, 42, 14, 19, 43, 15],

	// 19
	[3, 141, 113, 4, 142, 114],
	[3, 70, 44, 11, 71, 45],
	[17, 47, 21, 4, 48, 22],
	[9, 39, 13, 16, 40, 14],

	// 20
	[3, 135, 107, 5, 136, 108],
	[3, 67, 41, 13, 68, 42],
	[15, 54, 24, 5, 55, 25],
	[15, 43, 15, 10, 44, 16],

	// 21
	[4, 144, 116, 4, 145, 117],
	[17, 68, 42],
	[17, 50, 22, 6, 51, 23],
	[19, 46, 16, 6, 47, 17],

	// 22
	[2, 139, 111, 7, 140, 112],
	[17, 74, 46],
	[7, 54, 24, 16, 55, 25],
	[34, 37, 13],

	// 23
	[4, 151, 121, 5, 152, 122],
	[4, 75, 47, 14, 76, 48],
	[11, 54, 24, 14, 55, 25],
	[16, 45, 15, 14, 46, 16],

	// 24
	[6, 147, 117, 4, 148, 118],
	[6, 73, 45, 14, 74, 46],
	[11, 54, 24, 16, 55, 25],
	[30, 46, 16, 2, 47, 17],

	// 25
	[8, 132, 106, 4, 133, 107],
	[8, 75, 47, 13, 76, 48],
	[7, 54, 24, 22, 55, 25],
	[22, 45, 15, 13, 46, 16],

	// 26
	[10, 142, 114, 2, 143, 115],
	[19, 74, 46, 4, 75, 47],
	[28, 50, 22, 6, 51, 23],
	[33, 46, 16, 4, 47, 17],

	// 27
	[8, 152, 122, 4, 153, 123],
	[22, 73, 45, 3, 74, 46],
	[8, 53, 23, 26, 54, 24],
	[12, 45, 15, 28, 46, 16],

	// 28
	[3, 147, 117, 10, 148, 118],
	[3, 73, 45, 23, 74, 46],
	[4, 54, 24, 31, 55, 25],
	[11, 45, 15, 31, 46, 16],

	// 29
	[7, 146, 116, 7, 147, 117],
	[21, 73, 45, 7, 74, 46],
	[1, 53, 23, 37, 54, 24],
	[19, 45, 15, 26, 46, 16],

	// 30
	[5, 145, 115, 10, 146, 116],
	[19, 75, 47, 10, 76, 48],
	[15, 54, 24, 25, 55, 25],
	[23, 45, 15, 25, 46, 16],

	// 31
	[13, 145, 115, 3, 146, 116],
	[2, 74, 46, 29, 75, 47],
	[42, 54, 24, 1, 55, 25],
	[23, 45, 15, 28, 46, 16],

	// 32
	[17, 145, 115],
	[10, 74, 46, 23, 75, 47],
	[10, 54, 24, 35, 55, 25],
	[19, 45, 15, 35, 46, 16],

	// 33
	[17, 145, 115, 1, 146, 116],
	[14, 74, 46, 21, 75, 47],
	[29, 54, 24, 19, 55, 25],
	[11, 45, 15, 46, 46, 16],

	// 34
	[13, 145, 115, 6, 146, 116],
	[14, 74, 46, 23, 75, 47],
	[44, 54, 24, 7, 55, 25],
	[59, 46, 16, 1, 47, 17],

	// 35
	[12, 151, 121, 7, 152, 122],
	[12, 75, 47, 26, 76, 48],
	[39, 54, 24, 14, 55, 25],
	[22, 45, 15, 41, 46, 16],

	// 36
	[6, 151, 121, 14, 152, 122],
	[6, 75, 47, 34, 76, 48],
	[46, 54, 24, 10, 55, 25],
	[2, 45, 15, 64, 46, 16],

	// 37
	[17, 152, 122, 4, 153, 123],
	[29, 74, 46, 14, 75, 47],
	[49, 54, 24, 10, 55, 25],
	[24, 45, 15, 46, 46, 16],

	// 38
	[4, 152, 122, 18, 153, 123],
	[13, 74, 46, 32, 75, 47],
	[48, 54, 24, 14, 55, 25],
	[42, 45, 15, 32, 46, 16],

	// 39
	[20, 147, 117, 4, 148, 118],
	[40, 75, 47, 7, 76, 48],
	[43, 54, 24, 22, 55, 25],
	[10, 45, 15, 67, 46, 16],

	// 40
	[19, 148, 118, 6, 149, 119],
	[18, 75, 47, 31, 76, 48],
	[34, 54, 24, 34, 55, 25],
	[20, 45, 15, 61, 46, 16]
];

QRRSBlock.getRSBlocks = function(typeNumber, errorCorrectLevel) {
	
	var rsBlock = QRRSBlock.getRsBlockTable(typeNumber, errorCorrectLevel);
	
	if (rsBlock === undefined) {
		throw new Error("bad rs block @ typeNumber:" + typeNumber + "/errorCorrectLevel:" + errorCorrectLevel);
	}

	var length = rsBlock.length / 3;
	
	var list = [];
	
	for (var i = 0; i < length; i++) {

		var count = rsBlock[i * 3 + 0];
		var totalCount = rsBlock[i * 3 + 1];
		var dataCount  = rsBlock[i * 3 + 2];

		for (var j = 0; j < count; j++) {
			list.push(new QRRSBlock(totalCount, dataCount) );	
		}
	}
	
	return list;
};

QRRSBlock.getRsBlockTable = function(typeNumber, errorCorrectLevel) {

	switch(errorCorrectLevel) {
	case QRErrorCorrectLevel.L :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
	case QRErrorCorrectLevel.M :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
	case QRErrorCorrectLevel.Q :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
	case QRErrorCorrectLevel.H :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
	default :
		return undefined;
	}
};

module.exports = QRRSBlock;

  };
  __defs['QRUtil'] = function (module, exports, require) {
var QRMode = require('./QRMode');
var QRPolynomial = require('./QRPolynomial');
var QRMath = require('./QRMath');
var QRMaskPattern = require('./QRMaskPattern');

var QRUtil = {

    PATTERN_POSITION_TABLE : [
        [],
        [6, 18],
        [6, 22],
        [6, 26],
        [6, 30],
        [6, 34],
        [6, 22, 38],
        [6, 24, 42],
        [6, 26, 46],
        [6, 28, 50],
        [6, 30, 54],        
        [6, 32, 58],
        [6, 34, 62],
        [6, 26, 46, 66],
        [6, 26, 48, 70],
        [6, 26, 50, 74],
        [6, 30, 54, 78],
        [6, 30, 56, 82],
        [6, 30, 58, 86],
        [6, 34, 62, 90],
        [6, 28, 50, 72, 94],
        [6, 26, 50, 74, 98],
        [6, 30, 54, 78, 102],
        [6, 28, 54, 80, 106],
        [6, 32, 58, 84, 110],
        [6, 30, 58, 86, 114],
        [6, 34, 62, 90, 118],
        [6, 26, 50, 74, 98, 122],
        [6, 30, 54, 78, 102, 126],
        [6, 26, 52, 78, 104, 130],
        [6, 30, 56, 82, 108, 134],
        [6, 34, 60, 86, 112, 138],
        [6, 30, 58, 86, 114, 142],
        [6, 34, 62, 90, 118, 146],
        [6, 30, 54, 78, 102, 126, 150],
        [6, 24, 50, 76, 102, 128, 154],
        [6, 28, 54, 80, 106, 132, 158],
        [6, 32, 58, 84, 110, 136, 162],
        [6, 26, 54, 82, 110, 138, 166],
        [6, 30, 58, 86, 114, 142, 170]
    ],

    G15 : (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0),
    G18 : (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0),
    G15_MASK : (1 << 14) | (1 << 12) | (1 << 10)    | (1 << 4) | (1 << 1),

    getBCHTypeInfo : function(data) {
        var d = data << 10;
        while (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G15) >= 0) {
            d ^= (QRUtil.G15 << (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G15) ) );    
        }
        return ( (data << 10) | d) ^ QRUtil.G15_MASK;
    },

    getBCHTypeNumber : function(data) {
        var d = data << 12;
        while (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G18) >= 0) {
            d ^= (QRUtil.G18 << (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G18) ) );    
        }
        return (data << 12) | d;
    },

    getBCHDigit : function(data) {

        var digit = 0;

        while (data !== 0) {
            digit++;
            data >>>= 1;
        }

        return digit;
    },

    getPatternPosition : function(typeNumber) {
        return QRUtil.PATTERN_POSITION_TABLE[typeNumber - 1];
    },

    getMask : function(maskPattern, i, j) {
        
        switch (maskPattern) {
            
        case QRMaskPattern.PATTERN000 : return (i + j) % 2 === 0;
        case QRMaskPattern.PATTERN001 : return i % 2 === 0;
        case QRMaskPattern.PATTERN010 : return j % 3 === 0;
        case QRMaskPattern.PATTERN011 : return (i + j) % 3 === 0;
        case QRMaskPattern.PATTERN100 : return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 === 0;
        case QRMaskPattern.PATTERN101 : return (i * j) % 2 + (i * j) % 3 === 0;
        case QRMaskPattern.PATTERN110 : return ( (i * j) % 2 + (i * j) % 3) % 2 === 0;
        case QRMaskPattern.PATTERN111 : return ( (i * j) % 3 + (i + j) % 2) % 2 === 0;

        default :
            throw new Error("bad maskPattern:" + maskPattern);
        }
    },

    getErrorCorrectPolynomial : function(errorCorrectLength) {

        var a = new QRPolynomial([1], 0);

        for (var i = 0; i < errorCorrectLength; i++) {
            a = a.multiply(new QRPolynomial([1, QRMath.gexp(i)], 0) );
        }

        return a;
    },

    getLengthInBits : function(mode, type) {

        if (1 <= type && type < 10) {

            // 1 - 9

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 10;
            case QRMode.MODE_ALPHA_NUM  : return 9;
            case QRMode.MODE_8BIT_BYTE  : return 8;
            case QRMode.MODE_KANJI      : return 8;
            default :
                throw new Error("mode:" + mode);
            }

        } else if (type < 27) {

            // 10 - 26

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 12;
            case QRMode.MODE_ALPHA_NUM  : return 11;
            case QRMode.MODE_8BIT_BYTE  : return 16;
            case QRMode.MODE_KANJI      : return 10;
            default :
                throw new Error("mode:" + mode);
            }

        } else if (type < 41) {

            // 27 - 40

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 14;
            case QRMode.MODE_ALPHA_NUM  : return 13;
            case QRMode.MODE_8BIT_BYTE  : return 16;
            case QRMode.MODE_KANJI      : return 12;
            default :
                throw new Error("mode:" + mode);
            }

        } else {
            throw new Error("type:" + type);
        }
    },

    getLostPoint : function(qrCode) {
        
        var moduleCount = qrCode.getModuleCount();
        var lostPoint = 0;
        var row = 0; 
        var col = 0;

        
        // LEVEL1
        
        for (row = 0; row < moduleCount; row++) {

            for (col = 0; col < moduleCount; col++) {

                var sameCount = 0;
                var dark = qrCode.isDark(row, col);

                for (var r = -1; r <= 1; r++) {

                    if (row + r < 0 || moduleCount <= row + r) {
                        continue;
                    }

                    for (var c = -1; c <= 1; c++) {

                        if (col + c < 0 || moduleCount <= col + c) {
                            continue;
                        }

                        if (r === 0 && c === 0) {
                            continue;
                        }

                        if (dark === qrCode.isDark(row + r, col + c) ) {
                            sameCount++;
                        }
                    }
                }

                if (sameCount > 5) {
                    lostPoint += (3 + sameCount - 5);
                }
            }
        }

        // LEVEL2

        for (row = 0; row < moduleCount - 1; row++) {
            for (col = 0; col < moduleCount - 1; col++) {
                var count = 0;
                if (qrCode.isDark(row,     col    ) ) count++;
                if (qrCode.isDark(row + 1, col    ) ) count++;
                if (qrCode.isDark(row,     col + 1) ) count++;
                if (qrCode.isDark(row + 1, col + 1) ) count++;
                if (count === 0 || count === 4) {
                    lostPoint += 3;
                }
            }
        }

        // LEVEL3

        for (row = 0; row < moduleCount; row++) {
            for (col = 0; col < moduleCount - 6; col++) {
                if (qrCode.isDark(row, col) && 
                        !qrCode.isDark(row, col + 1) && 
                         qrCode.isDark(row, col + 2) && 
                         qrCode.isDark(row, col + 3) && 
                         qrCode.isDark(row, col + 4) && 
                        !qrCode.isDark(row, col + 5) && 
                         qrCode.isDark(row, col + 6) ) {
                    lostPoint += 40;
                }
            }
        }

        for (col = 0; col < moduleCount; col++) {
            for (row = 0; row < moduleCount - 6; row++) {
                if (qrCode.isDark(row, col) &&
                        !qrCode.isDark(row + 1, col) &&
                         qrCode.isDark(row + 2, col) &&
                         qrCode.isDark(row + 3, col) &&
                         qrCode.isDark(row + 4, col) &&
                        !qrCode.isDark(row + 5, col) &&
                         qrCode.isDark(row + 6, col) ) {
                    lostPoint += 40;
                }
            }
        }

        // LEVEL4
        
        var darkCount = 0;

        for (col = 0; col < moduleCount; col++) {
            for (row = 0; row < moduleCount; row++) {
                if (qrCode.isDark(row, col) ) {
                    darkCount++;
                }
            }
        }
        
        var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
        lostPoint += ratio * 10;

        return lostPoint;       
    }

};

module.exports = QRUtil;

  };
  __defs['index'] = function (module, exports, require) {
//---------------------------------------------------------------------
// QRCode for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//   http://www.opensource.org/licenses/mit-license.php
//
// The word "QR Code" is registered trademark of 
// DENSO WAVE INCORPORATED
//   http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------
// Modified to work in node for this project (and some refactoring)
//---------------------------------------------------------------------

var QR8bitByte = require('./QR8bitByte');
var QRUtil = require('./QRUtil');
var QRPolynomial = require('./QRPolynomial');
var QRRSBlock = require('./QRRSBlock');
var QRBitBuffer = require('./QRBitBuffer');

function QRCode(typeNumber, errorCorrectLevel) {
	this.typeNumber = typeNumber;
	this.errorCorrectLevel = errorCorrectLevel;
	this.modules = null;
	this.moduleCount = 0;
	this.dataCache = null;
	this.dataList = [];
}

QRCode.prototype = {
	
	addData : function(data) {
		var newData = new QR8bitByte(data);
		this.dataList.push(newData);
		this.dataCache = null;
	},
	
	isDark : function(row, col) {
		if (row < 0 || this.moduleCount <= row || col < 0 || this.moduleCount <= col) {
			throw new Error(row + "," + col);
		}
		return this.modules[row][col];
	},

	getModuleCount : function() {
		return this.moduleCount;
	},
	
	make : function() {
		// Calculate automatically typeNumber if provided is < 1
		if (this.typeNumber < 1 ){
			var typeNumber = 1;
			for (typeNumber = 1; typeNumber < 40; typeNumber++) {
				var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, this.errorCorrectLevel);

				var buffer = new QRBitBuffer();
				var totalDataCount = 0;
				for (var i = 0; i < rsBlocks.length; i++) {
					totalDataCount += rsBlocks[i].dataCount;
				}

				for (var x = 0; x < this.dataList.length; x++) {
					var data = this.dataList[x];
					buffer.put(data.mode, 4);
					buffer.put(data.getLength(), QRUtil.getLengthInBits(data.mode, typeNumber) );
					data.write(buffer);
				}
				if (buffer.getLengthInBits() <= totalDataCount * 8)
					break;
			}
			this.typeNumber = typeNumber;
		}
		this.makeImpl(false, this.getBestMaskPattern() );
	},
	
	makeImpl : function(test, maskPattern) {
		
		this.moduleCount = this.typeNumber * 4 + 17;
		this.modules = new Array(this.moduleCount);
		
		for (var row = 0; row < this.moduleCount; row++) {
			
			this.modules[row] = new Array(this.moduleCount);
			
			for (var col = 0; col < this.moduleCount; col++) {
				this.modules[row][col] = null;//(col + row) % 3;
			}
		}
	
		this.setupPositionProbePattern(0, 0);
		this.setupPositionProbePattern(this.moduleCount - 7, 0);
		this.setupPositionProbePattern(0, this.moduleCount - 7);
		this.setupPositionAdjustPattern();
		this.setupTimingPattern();
		this.setupTypeInfo(test, maskPattern);
		
		if (this.typeNumber >= 7) {
			this.setupTypeNumber(test);
		}
	
		if (this.dataCache === null) {
			this.dataCache = QRCode.createData(this.typeNumber, this.errorCorrectLevel, this.dataList);
		}
	
		this.mapData(this.dataCache, maskPattern);
	},

	setupPositionProbePattern : function(row, col)  {
		
		for (var r = -1; r <= 7; r++) {
			
			if (row + r <= -1 || this.moduleCount <= row + r) continue;
			
			for (var c = -1; c <= 7; c++) {
				
				if (col + c <= -1 || this.moduleCount <= col + c) continue;
				
				if ( (0 <= r && r <= 6 && (c === 0 || c === 6) ) || 
                     (0 <= c && c <= 6 && (r === 0 || r === 6) ) || 
                     (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
					this.modules[row + r][col + c] = true;
				} else {
					this.modules[row + r][col + c] = false;
				}
			}		
		}		
	},
	
	getBestMaskPattern : function() {
	
		var minLostPoint = 0;
		var pattern = 0;
	
		for (var i = 0; i < 8; i++) {
			
			this.makeImpl(true, i);
	
			var lostPoint = QRUtil.getLostPoint(this);
	
			if (i === 0 || minLostPoint >  lostPoint) {
				minLostPoint = lostPoint;
				pattern = i;
			}
		}
	
		return pattern;
	},
	
	createMovieClip : function(target_mc, instance_name, depth) {
	
		var qr_mc = target_mc.createEmptyMovieClip(instance_name, depth);
		var cs = 1;
	
		this.make();

		for (var row = 0; row < this.modules.length; row++) {
			
			var y = row * cs;
			
			for (var col = 0; col < this.modules[row].length; col++) {
	
				var x = col * cs;
				var dark = this.modules[row][col];
			
				if (dark) {
					qr_mc.beginFill(0, 100);
					qr_mc.moveTo(x, y);
					qr_mc.lineTo(x + cs, y);
					qr_mc.lineTo(x + cs, y + cs);
					qr_mc.lineTo(x, y + cs);
					qr_mc.endFill();
				}
			}
		}
		
		return qr_mc;
	},

	setupTimingPattern : function() {
		
		for (var r = 8; r < this.moduleCount - 8; r++) {
			if (this.modules[r][6] !== null) {
				continue;
			}
			this.modules[r][6] = (r % 2 === 0);
		}
	
		for (var c = 8; c < this.moduleCount - 8; c++) {
			if (this.modules[6][c] !== null) {
				continue;
			}
			this.modules[6][c] = (c % 2 === 0);
		}
	},
	
	setupPositionAdjustPattern : function() {
	
		var pos = QRUtil.getPatternPosition(this.typeNumber);
		
		for (var i = 0; i < pos.length; i++) {
		
			for (var j = 0; j < pos.length; j++) {
			
				var row = pos[i];
				var col = pos[j];
				
				if (this.modules[row][col] !== null) {
					continue;
				}
				
				for (var r = -2; r <= 2; r++) {
				
					for (var c = -2; c <= 2; c++) {
					
						if (Math.abs(r) === 2 || 
                            Math.abs(c) === 2 ||
                            (r === 0 && c === 0) ) {
							this.modules[row + r][col + c] = true;
						} else {
							this.modules[row + r][col + c] = false;
						}
					}
				}
			}
		}
	},
	
	setupTypeNumber : function(test) {
	
		var bits = QRUtil.getBCHTypeNumber(this.typeNumber);
        var mod;
	
		for (var i = 0; i < 18; i++) {
			mod = (!test && ( (bits >> i) & 1) === 1);
			this.modules[Math.floor(i / 3)][i % 3 + this.moduleCount - 8 - 3] = mod;
		}
	
		for (var x = 0; x < 18; x++) {
			mod = (!test && ( (bits >> x) & 1) === 1);
			this.modules[x % 3 + this.moduleCount - 8 - 3][Math.floor(x / 3)] = mod;
		}
	},
	
	setupTypeInfo : function(test, maskPattern) {
	
		var data = (this.errorCorrectLevel << 3) | maskPattern;
		var bits = QRUtil.getBCHTypeInfo(data);
        var mod;
	
		// vertical		
		for (var v = 0; v < 15; v++) {
	
			mod = (!test && ( (bits >> v) & 1) === 1);
	
			if (v < 6) {
				this.modules[v][8] = mod;
			} else if (v < 8) {
				this.modules[v + 1][8] = mod;
			} else {
				this.modules[this.moduleCount - 15 + v][8] = mod;
			}
		}
	
		// horizontal
		for (var h = 0; h < 15; h++) {
	
			mod = (!test && ( (bits >> h) & 1) === 1);
			
			if (h < 8) {
				this.modules[8][this.moduleCount - h - 1] = mod;
			} else if (h < 9) {
				this.modules[8][15 - h - 1 + 1] = mod;
			} else {
				this.modules[8][15 - h - 1] = mod;
			}
		}
	
		// fixed module
		this.modules[this.moduleCount - 8][8] = (!test);
	
	},
	
	mapData : function(data, maskPattern) {
		
		var inc = -1;
		var row = this.moduleCount - 1;
		var bitIndex = 7;
		var byteIndex = 0;
		
		for (var col = this.moduleCount - 1; col > 0; col -= 2) {
	
			if (col === 6) col--;
	
			while (true) {
	
				for (var c = 0; c < 2; c++) {
					
					if (this.modules[row][col - c] === null) {
						
						var dark = false;
	
						if (byteIndex < data.length) {
							dark = ( ( (data[byteIndex] >>> bitIndex) & 1) === 1);
						}
	
						var mask = QRUtil.getMask(maskPattern, row, col - c);
	
						if (mask) {
							dark = !dark;
						}
						
						this.modules[row][col - c] = dark;
						bitIndex--;
	
						if (bitIndex === -1) {
							byteIndex++;
							bitIndex = 7;
						}
					}
				}
								
				row += inc;
	
				if (row < 0 || this.moduleCount <= row) {
					row -= inc;
					inc = -inc;
					break;
				}
			}
		}
		
	}

};

QRCode.PAD0 = 0xEC;
QRCode.PAD1 = 0x11;

QRCode.createData = function(typeNumber, errorCorrectLevel, dataList) {
	
	var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectLevel);
	
	var buffer = new QRBitBuffer();
	
	for (var i = 0; i < dataList.length; i++) {
		var data = dataList[i];
		buffer.put(data.mode, 4);
		buffer.put(data.getLength(), QRUtil.getLengthInBits(data.mode, typeNumber) );
		data.write(buffer);
	}

	// calc num max data.
	var totalDataCount = 0;
	for (var x = 0; x < rsBlocks.length; x++) {
		totalDataCount += rsBlocks[x].dataCount;
	}

	if (buffer.getLengthInBits() > totalDataCount * 8) {
		throw new Error("code length overflow. (" + 
            buffer.getLengthInBits() + 
            ">" +  
            totalDataCount * 8 + 
            ")");
	}

	// end code
	if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
		buffer.put(0, 4);
	}

	// padding
	while (buffer.getLengthInBits() % 8 !== 0) {
		buffer.putBit(false);
	}

	// padding
	while (true) {
		
		if (buffer.getLengthInBits() >= totalDataCount * 8) {
			break;
		}
		buffer.put(QRCode.PAD0, 8);
		
		if (buffer.getLengthInBits() >= totalDataCount * 8) {
			break;
		}
		buffer.put(QRCode.PAD1, 8);
	}

	return QRCode.createBytes(buffer, rsBlocks);
};

QRCode.createBytes = function(buffer, rsBlocks) {

	var offset = 0;
	
	var maxDcCount = 0;
	var maxEcCount = 0;
	
	var dcdata = new Array(rsBlocks.length);
	var ecdata = new Array(rsBlocks.length);
	
	for (var r = 0; r < rsBlocks.length; r++) {

		var dcCount = rsBlocks[r].dataCount;
		var ecCount = rsBlocks[r].totalCount - dcCount;

		maxDcCount = Math.max(maxDcCount, dcCount);
		maxEcCount = Math.max(maxEcCount, ecCount);
		
		dcdata[r] = new Array(dcCount);
		
		for (var i = 0; i < dcdata[r].length; i++) {
			dcdata[r][i] = 0xff & buffer.buffer[i + offset];
		}
		offset += dcCount;
		
		var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
		var rawPoly = new QRPolynomial(dcdata[r], rsPoly.getLength() - 1);

		var modPoly = rawPoly.mod(rsPoly);
		ecdata[r] = new Array(rsPoly.getLength() - 1);
		for (var x = 0; x < ecdata[r].length; x++) {
            var modIndex = x + modPoly.getLength() - ecdata[r].length;
			ecdata[r][x] = (modIndex >= 0)? modPoly.get(modIndex) : 0;
		}

	}
	
	var totalCodeCount = 0;
	for (var y = 0; y < rsBlocks.length; y++) {
		totalCodeCount += rsBlocks[y].totalCount;
	}

	var data = new Array(totalCodeCount);
	var index = 0;

	for (var z = 0; z < maxDcCount; z++) {
		for (var s = 0; s < rsBlocks.length; s++) {
			if (z < dcdata[s].length) {
				data[index++] = dcdata[s][z];
			}
		}
	}

	for (var xx = 0; xx < maxEcCount; xx++) {
		for (var t = 0; t < rsBlocks.length; t++) {
			if (xx < ecdata[t].length) {
				data[index++] = ecdata[t][xx];
			}
		}
	}

	return data;

};

module.exports = QRCode;

  };
  return { QRCode: __req('index'), ECL: __req('QRErrorCorrectLevel') };
})();
// ---------- helpers for invoice words and GST
function amountInWords(n) {
  n = Math.round((Number(n) || 0) * 100) / 100;
  const rupees = Math.floor(n), paise = Math.round((n - rupees) * 100);
  const a = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = x => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? " " + a[x % 10] : "");
  const three = x => (x >= 100 ? a[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " : "") : "") + (x % 100 ? two(x % 100) : "");
  const words = x => {
    if (!x) return "Zero";
    const parts = []; const cr = Math.floor(x / 1e7); x %= 1e7; const lk = Math.floor(x / 1e5); x %= 1e5; const th = Math.floor(x / 1e3); x %= 1e3;
    if (cr) parts.push(words(cr) + " Crore"); if (lk) parts.push(two(lk) + " Lakh"); if (th) parts.push(two(th) + " Thousand"); if (x) parts.push(three(x));
    return parts.join(" ");
  };
  const unit = S.settings.currency === "INR" ? ["Rupees", "Paise"] : [S.settings.currency || "", "Cents"];
  return `${unit[0]} ${words(rupees)}${paise ? ` and ${two(paise)} ${unit[1]}` : ""} Only`;
}
// CGST+SGST when seller and buyer are in the same state, otherwise IGST
function gstSplit(r) {
  const t = lineTotals(r); const rate = r.noGst ? 0 : Number(r.taxPct) || 0;
  const acc = byId("accounts", r.accountId) || byId("leads", r.leadId);
  const mine = String(S.settings.state || "").trim().toLowerCase(); const theirs = String(acc?.state || "").trim().toLowerCase();
  const intra = !theirs || !mine || mine === theirs;
  return intra ? { intra, rate, cgst: t.tax / 2, sgst: t.tax / 2, igst: 0, place: acc?.state || S.settings.state || "" } : { intra, rate, cgst: 0, sgst: 0, igst: t.tax, place: acc?.state || "" };
}
function upiLink(r) {
  const upi = (S.settings.upiId || "").trim(); if (!upi) return "";
  const amt = Math.max(0, balanceOf(r)).toFixed(2);
  return `upi://pay?pa=${upi.replace(/[^\w.@-]/g, "")}&pn=${encodeURIComponent(S.settings.legalName || S.settings.company || "")}&am=${amt}&cu=INR&tn=${encodeURIComponent((r.number || "") + " payment")}`;
}

// ---------- quote / invoice: data for the fixed HTML/CSS template (client/src/invoice)
const ddmmyyyy = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : (s || ""); };
function upiQrSvg(r) {
  const link = upiLink(r); if (!link || balanceOf(r) <= 0) return "";
  try { const q = new QRLib.QRCode(-1, QRLib.ECL.M); q.addData(link); q.make(); const n = q.getModuleCount(); let p = ""; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) p += `M${x} ${y}h1v1h-1z`; return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path d="${p}" fill="#000"/></svg>`; } catch (e) { return ""; }
}
function invoiceData(m, r) {
  const isInv = m === "invoices", isPro = m === "proformas"; const st = S.settings; const t = lineTotals(r); const g = gstSplit(r);
  const lead = byId("leads", r.leadId);
  const acc = byId("accounts", r.accountId) || (lead ? { name: lead.company || MODULES.leads.title(lead), street: lead.street, city: lead.city, state: lead.state, zip: lead.zip } : null);
  const con = byId("contacts", r.contactId);
  const conName = con ? MODULES.contacts.title(con) : lead ? MODULES.leads.title(lead) : "";
  const phone = con?.mobile || con?.phone || lead?.mobile || lead?.phone || acc?.phone || "";
  const email = con?.email || lead?.email || acc?.email || "";
  const billName = acc?.name || conName;
  const lines = [];
  if (acc?.name && conName && conName !== acc.name) lines.push({ value: conName });
  const addr = [acc?.street, [acc?.city, acc?.state, acc?.zip].filter(Boolean).join(", ")].filter(Boolean).join(", ");
  if (addr) lines.push({ value: addr });
  if (acc?.gstin) lines.push({ label: "GSTIN", value: acc.gstin });
  if (phone) lines.push({ label: "Ph", value: phone });
  if (email) lines.push({ value: email });
  const pos = r.noGst ? "" : placeOfSupply(g.place); if (pos) lines.push({ label: "Place of Supply", value: pos });
  const items = (r.items || []).map(it => { const p = byId("products", it.productId); return { name: itemName(it), note: it.note || "", hsn: it.hsn || p?.hsn || "", rate: Number(it.price) || 0, qty: Number(it.qty) || 0, amount: lineAmt(it) }; });
  const totals = [];
  if (t.disc) totals.push({ label: "Sub Total", value: invMoney(t.sub) }, { label: `Discount${r.discType === "%" ? ` (${num(r.discount)}%)` : ""}`, value: "- " + invMoney(t.disc) });
  if (!r.noGst) totals.push({ label: "Taxable Amount", value: invMoney(t.taxable) });
  if (t.tax) { if (g.intra) totals.push({ label: `CGST @ ${num(g.rate / 2)}%`, value: invMoney(g.cgst) }, { label: `SGST @ ${num(g.rate / 2)}%`, value: invMoney(g.sgst) }); else totals.push({ label: `IGST @ ${num(g.rate)}%`, value: invMoney(g.igst) }); }
  if (t.adj) totals.push({ label: "Adjustment", value: invMoney(t.adj) });
  const after = [];
  if (isInv) { const paid = paidOf(r); if (paid) after.push({ label: "Amount Paid", value: invMoney(paid) }, { label: "Balance Due", value: invMoney(Math.max(0, balanceOf(r))) }); }
  const meta = isInv ? [["Invoice #", r.number, true], ["Invoice Date", ddmmyyyy(r.invoiceDate), true], ["Due Date", ddmmyyyy(r.dueDate), false]]
    : isPro ? [["Proforma #", r.number, true], ["Date", ddmmyyyy(r.piDate || String(r.createdAt || "").slice(0, 10)), true], ["Valid Until", ddmmyyyy(r.validUntil), false]]
    : [["Quote #", r.number, true], ["Date", ddmmyyyy(String(r.createdAt || "").slice(0, 10)), true], ["Valid Until", ddmmyyyy(r.validUntil), false]];
  const bank = (isInv || isPro) ? [["Account Name", st.accountName || st.legalName || st.company], ["Bank Name", st.bankName], ["Account Number", st.accountNo], ["IFSC Code", st.ifsc], ["Branch", st.branch], ["UPI ID", st.upiId]].filter(x => x[1] && (x[0] !== "Account Name" || st.bankName || st.accountNo)).map(([label, value]) => ({ label, value })) : [];
  return {
    title: isInv ? (r.noGst ? "INVOICE" : "TAX INVOICE") : isPro ? "PROFORMA INVOICE" : "QUOTATION",
    copyLabel: isInv || isPro ? "ORIGINAL FOR RECIPIENT" : "",
    meta,
    seller: {
      name: st.legalName || st.company || "",
      gstin: st.gstin || "",
      address: [st.street, [st.city, st.state && st.state.toUpperCase(), st.zip].filter(Boolean).join(", ")].filter(Boolean),
      contact: [st.phone, st.email].filter(Boolean).join(" · "),
      logo: brandLogoSrc(),
      signature: st.signature || "",
    },
    billTo: { name: billName, lines },
    items, totalQty: items.reduce((s, it) => s + it.qty, 0),
    amountInWords: amountInWords(t.total),
    totals, total: invMoney(t.total), after,
    bank, upiQr: isInv || isPro ? upiQrSvg(r) : "",
    terms: splitTerms(r.terms || st.invoiceTerms || ""),
    footer: st.invoiceFooter || "",
  };
}
async function buildDocPdf(m, r) { return invoicePdfBytes(invoiceData(m, r)); }
function bytesToB64(bytes) { let s = ""; const CH = 0x8000; for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH)); return btoa(s); }
const docFileName = (m, r) => `${(r.number || docWord(m))}${r.subject ? " - " + r.subject : ""}`.replace(/[^\w\- .]+/g, "-").replace(/-+/g, "-").slice(0, 80) + ".pdf";

/* =====================================================================
   HEX CRM — messaging (WhatsApp + email templates), invoice sending,
   payments, document preview, attachments
   ===================================================================== */
Object.assign(IP, {
  eye: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  rupee: "M6 3h12M6 8h12M6 13l8.5 8M6 13h3a5 5 0 0 0 0-10",
  send: "M22 2L11 13M22 2l-7 20-4-9-9-4z",
  chat: "M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z",
  target: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  clip: "M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5",
  whatsapp: "M3 21l1.6-4.8A8.6 8.6 0 1 1 8 19.6zM9 8.5c0 3.5 3 6.5 6.5 6.5l1.2-1.6-2-1-1 .8a4.6 4.6 0 0 1-2.4-2.4l.8-1-1-2z",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6",
  form: "M4 4h16v16H4zM8 9h8M8 13h8M8 17h4",
  copy2: "M8 4v12a2 2 0 0 0 2 2h8M16 2H10a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V6z",
});

// ---------- merge fields
const MERGE_FIELDS = [
  ["FirstName", "Customer's first name"], ["FullName", "Customer's full name"], ["Company", "Customer's company"], ["Email", "Customer's email"], ["Phone", "Customer's phone"],
  ["MyName", "Your name"], ["MyCompany", "Your company"], ["MyPhone", "Your company phone"], ["MyEmail", "Your company email"], ["MyWebsite", "Your website"],
  ["DealName", "Deal name"], ["DealAmount", "Deal amount"],
  ["QuoteNumber", "Quote number"], ["QuoteSubject", "Quote subject"], ["QuoteTotal", "Quote total"], ["ValidUntil", "Quote valid until"],
  ["InvoiceNumber", "Invoice number"], ["InvoiceDate", "Invoice date"], ["InvoiceTotal", "Invoice total"], ["AmountPaid", "Amount paid so far"], ["BalanceDue", "Balance due"], ["DueDate", "Invoice due date"], ["DaysOverdue", "Days past due date"],
  ["LastPaymentAmount", "Last payment amount"], ["LastPaymentDate", "Last payment date"], ["UPI", "Your UPI ID"], ["BankDetails", "Your bank details"],
  ["MeetingTitle", "Meeting title"], ["MeetingDate", "Meeting date"], ["MeetingTime", "Meeting time"], ["MeetingLocation", "Meeting location"],
  ["CaseNumber", "Support case number"], ["CaseSubject", "Support case subject"], ["CaseStatus", "Support case status"], ["Today", "Today's date"],
];
function mergeCtx(m, r) {
  let person = null, acc = null, deal = null, quote = null, inv = null, meet = null, cas = null, lead = null;
  const A = id => byId("accounts", id), C = id => byId("contacts", id);
  if (!r) return {};
  if (MODULES[m]?.activity) {
    const base = r.relatedModule ? mergeCtxRaw(r.relatedModule, byId(r.relatedModule, r.relatedId)) : {};
    ({ person, acc, deal, quote, inv, cas, lead } = base);
    if (m === "meetings") meet = r;
  } else ({ person, acc, deal, quote, inv, meet, cas, lead } = mergeCtxRaw(m, r));
  return { person, acc, deal, quote, inv, meet, cas, lead };
}
function mergeCtxRaw(m, r) {
  const o = { person: null, acc: null, deal: null, quote: null, inv: null, meet: null, cas: null, lead: null };
  if (!r) return o;
  const A = id => byId("accounts", id), C = id => byId("contacts", id);
  if (m === "leads") { o.person = r; o.lead = r; }
  else if (m === "contacts") { o.person = r; o.acc = A(r.accountId); }
  else if (m === "accounts") { o.acc = r; }
  else if (m === "deals") { o.deal = r; o.acc = A(r.accountId); o.person = C(r.contactId); }
  else if (m === "quotes") { o.quote = r; o.acc = A(r.accountId); o.person = C(r.contactId); o.deal = byId("deals", r.dealId); }
  else if (m === "proformas") { o.quote = r; o.acc = A(r.accountId); o.person = C(r.contactId) || byId("leads", r.leadId); o.deal = byId("deals", r.dealId); o.lead = byId("leads", r.leadId); }
  else if (m === "invoices") { o.inv = r; o.acc = A(r.accountId); o.person = C(r.contactId); o.deal = byId("deals", r.dealId); o.quote = byId("quotes", r.quoteId); }
  else if (m === "cases") { o.cas = r; o.acc = A(r.accountId); o.person = C(r.contactId); }
  if (!o.person && o.acc) o.person = S.data.contacts.find(c => c.accountId === o.acc.id) || null;
  if (!o.acc && o.person && o.person.accountId) o.acc = A(o.person.accountId);
  // next upcoming meeting linked to this record
  const upcoming = S.data.meetings.filter(x => x.relatedModule === m && x.relatedId === r.id && String(x.start).slice(0, 10) >= todayStr()).sort((a, b) => String(a.start).localeCompare(String(b.start)))[0];
  o.meet = upcoming || null;
  return o;
}
function mergeValues(m, r) {
  const { person, acc, deal, quote, inv, meet, cas, lead } = mergeCtx(m, r);
  const st = S.settings; const v = {};
  const pFirst = person ? (person.firstName || (person.fullName ? splitName(person.fullName.replace(/^(Dr|Mr|Ms|Mrs)\.?\s+/i, "")).firstName || person.fullName : "")) : "";
  const pname = person ? (pFirst ? pFirst.replace(/^(Dr|Mr|Ms|Mrs)\.?\s+/i, "") : person.lastName) : "";
  v.FirstName = pname || (acc ? acc.name : "");
  v.FullName = person ? personName(person) : (acc?.name || "");
  v.Company = lead ? (lead.company || "") : (acc?.name || "");
  v.Email = person?.email || ""; v.Phone = person?.mobile || person?.phone || acc?.phone || "";
  v.MyName = S.me; v.MyCompany = st.company || ""; v.MyPhone = st.phone || ""; v.MyEmail = st.email || ""; v.MyWebsite = st.website || "";
  if (deal) { v.DealName = deal.name; v.DealAmount = money(deal.amount); }
  if (quote) { v.QuoteNumber = quote.number; v.QuoteSubject = quote.subject; v.QuoteTotal = money(lineTotals(quote).total); v.ValidUntil = fmtDate(quote.validUntil); }
  if (inv) {
    v.InvoiceNumber = inv.number; v.InvoiceDate = fmtDate(inv.invoiceDate); v.InvoiceTotal = money(lineTotals(inv).total);
    v.AmountPaid = money(paidOf(inv)); v.BalanceDue = money(Math.max(0, balanceOf(inv))); v.DueDate = fmtDate(inv.dueDate);
    v.DaysOverdue = inv.dueDate && inv.dueDate < todayStr() ? String(dayDiff(todayStr(), inv.dueDate)) : "0";
    const lp = (inv.payments || []).slice(-1)[0]; if (lp) { v.LastPaymentAmount = money(lp.amount); v.LastPaymentDate = fmtDate(lp.date); }
  }
  if (st.upiId) v.UPI = st.upiId;
  if (st.bankName || st.accountNo) v.BankDetails = [st.bankName && `Bank: ${st.bankName}`, `A/c name: ${st.accountName || st.legalName || st.company}`, st.accountNo && `A/c no: ${st.accountNo}`, st.ifsc && `IFSC: ${st.ifsc}`].filter(Boolean).join("\n");
  if (meet) { v.MeetingTitle = meet.title; v.MeetingDate = fmtDate(meet.start); v.MeetingTime = fmtDT(meet.start).split(", ").pop(); v.MeetingLocation = meet.location || ""; }
  if (cas) { v.CaseNumber = cas.number; v.CaseSubject = cas.subject; v.CaseStatus = cas.status; }
  v.Today = fmtDate(todayStr());
  return v;
}
function fillTemplate(text, vals) { return String(text || "").replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (vals && vals[k] != null && vals[k] !== "") ? vals[k] : "____"); }
const TPL_CATS = ["General", "Leads", "Deals", "Meetings", "Quotes", "Proformas", "Invoices", "Payments", "Support", "Greetings"];
const CAT_FOR_MODULE = { leads: ["Leads", "General"], contacts: ["General", "Leads", "Deals"], accounts: ["General", "Greetings"], deals: ["Deals", "Meetings", "General"], quotes: ["Quotes"], proformas: ["Proformas", "Quotes", "Invoices"], invoices: ["Invoices", "Payments"], cases: ["Support"], meetings: ["Meetings"], tasks: ["General"], calls: ["General"], campaigns: ["Greetings", "General"] };

// ---------- starter templates (added on request from the Templates page)
const DEFAULT_TEMPLATES = DEFAULT_TEMPLATES_DATA;
const templatesOf = channel => S.data.templates.filter(t => t.channel === channel).sort((a, b) => TPL_CATS.indexOf(a.category) - TPL_CATS.indexOf(b.category) || String(a.name).localeCompare(String(b.name)));
function hiMerge(text) { return esc(text).replace(/\{\{\s*(\w+)\s*\}\}/g, '<span class="mfld">{{$1}}</span>').replace(/\*([^*\n]+)\*/g, "<b>*$1*</b>"); }

// ---------- Templates page
function renderTemplates() {
  const tplTabs = [["whatsapp", "WhatsApp", "whatsapp"], ["email", "Email", "mail"]].filter(([k]) => canViewSub("templates." + k));
  if (!tplTabs.length) return `<div class="card empty"><b>No template channels enabled</b>Ask your Admin for access.</div>`;
  const tab = tplTabs.some(([k]) => k === S.tplTab) ? S.tplTab : tplTabs[0][0];
  S.tplTab = tab;
  const list = templatesOf(tab);
  const subK = "templates." + tab;
  const canCr = isAdmin() && canCreateSub(subK);
  const canEd = isAdmin() && canEditSub(subK);
  const canDl = isAdmin() && canDeleteSub(subK);
  const ctxRec = S.tplCtx ? byId(S.tplCtx.m, S.tplCtx.id) : null; const vals = ctxRec ? mergeValues(S.tplCtx.m, ctxRec) : null;
  const pickOpts = ["contacts", "leads", "deals", "quotes", "invoices", "cases"].filter(canOpen).map(m => `<optgroup label="${MODULES[m].label}">${vis(m).slice().sort((a, b) => MODULES[m].title(a).localeCompare(MODULES[m].title(b))).map(r => `<option value="${m}:${r.id}" ${S.tplCtx && S.tplCtx.m === m && S.tplCtx.id === r.id ? "selected" : ""}>${esc(MODULES[m].title(r))}</option>`).join("")}</optgroup>`).join("");
  const cards = list.map(t => {
    const text = vals ? fillTemplate(t.body, vals) : t.body;
    return `<div class="card tpl"><div class="cardH"><span class="pill ${t.channel === "whatsapp" ? "green" : "blue"}">${esc(t.category || "General")}</span><h3>${esc(t.name)}</h3><span class="sp"></span>
      <button class="btn sm pri" data-act="tplCopy" data-id="${t.id}">${ic("copy")}Copy</button>${canEd ? `<button class="iconBtn" data-act="tplEdit" data-id="${t.id}" aria-label="Edit template">${ic("edit")}</button>` : ""}${canDl ? `<button class="iconBtn" data-act="tplDel" data-id="${t.id}" aria-label="Delete template">${ic("trash")}</button>` : ""}</div>
      ${t.subject ? `<div class="tplSub"><span class="muted">Subject:</span> ${vals ? esc(fillTemplate(t.subject, vals)) : hiMerge(t.subject)}</div>` : ""}
      <div class="tplBody ${t.channel === "whatsapp" ? "wa" : ""}">${vals ? esc(text).replace(/\*([^*\n]+)\*/g, "<b>$1</b>") : hiMerge(text)}</div></div>`;
  }).join("");
  return `<div class="ph"><div><h1>Templates</h1><div class="muted" style="margin-top:3px">Ready-made messages. Pick a customer to fill in their details, then copy and paste into WhatsApp or your email.</div></div><span class="sp"></span>
      ${canCr ? `<button class="btn pri" data-act="tplNew">${ic("plus")}New Template</button>` : ""}</div>
    <div class="ph"><div class="seg">${tplTabs.map(([k, l, icon]) => `<button class="${tab === k ? "on" : ""}" data-act="tplTab" data-v="${k}">${ic(icon)}${l} (${templatesOf(k).length})</button>`).join("")}</div>
      <span class="sp"></span><label class="who"><span>Fill in details for</span><select class="viewSel" data-change="tplCtx" style="max-width:280px"><option value="">— Show placeholders —</option>${pickOpts}</select></label></div>
    ${list.length ? `<div class="tplGrid">${cards}</div>` : `<div class="card empty"><b>No ${tab === "whatsapp" ? "WhatsApp" : "email"} templates yet</b>Start with our ready-made set, written for Indian B2B sales and collections.<div style="margin-top:14px">${canCr ? `<button class="btn pri" data-act="tplSeed">${ic("plus")}Add starter templates</button>` : ""}</div></div>`}
    <p class="hint" style="margin-top:14px">Words in <span class="mfld">{{double braces}}</span> are filled in automatically from the record — e.g. <span class="mfld">{{FirstName}}</span>, <span class="mfld">{{BalanceDue}}</span>, <span class="mfld">{{UPI}}</span>. Text between *stars* shows in <b>bold</b> on WhatsApp. Anything that can't be filled shows as ____ so you can spot it before sending.</p>`;
}
function templateForm(existing) {
  if (!guard() || !needRole(isAdmin, "Only an Admin can manage templates.")) return;
  const t = existing ? clone(existing) : { channel: S.tplTab || "whatsapp", category: "General", name: "", subject: "", body: "" };
  openModal(`<div class="mh"><h2>${existing ? "Edit" : "New"} Template</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="fg">
      <div class="fi w"><label>Template name <span class="req">*</span></label><input id="tName" value="${esc(t.name)}" placeholder="e.g. Payment reminder – friendly"></div>
      <div class="fi"><label>Channel</label><select id="tCh"><option value="whatsapp" ${t.channel === "whatsapp" ? "selected" : ""}>WhatsApp</option><option value="email" ${t.channel === "email" ? "selected" : ""}>Email</option></select></div>
      <div class="fi"><label>Category</label><select id="tCat">${TPL_CATS.map(c => `<option ${c === t.category ? "selected" : ""}>${c}</option>`).join("")}</select></div>
      <div class="fi w" id="tSubWrap" ${t.channel === "email" ? "" : "hidden"}><label>Email subject</label><input id="tSub" value="${esc(t.subject || "")}"></div>
      <div class="fi w"><label style="display:flex;justify-content:space-between;align-items:center">Message <select id="tIns" style="width:auto;height:30px"><option value="">+ Insert field…</option>${MERGE_FIELDS.map(([k, d]) => `<option value="${k}">${esc(d)} — {{${k}}}</option>`).join("")}</select></label><textarea id="tBody" style="min-height:220px">${esc(t.body)}</textarea></div>
    </div></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="tSave">Save template</button></div>`);
  $("#tCh").onchange = e => { $("#tSubWrap").hidden = e.target.value !== "email"; };
  $("#tIns").onchange = e => { const k = e.target.value; if (!k) return; const ta = $("#tBody"); const p = ta.selectionStart || ta.value.length; ta.value = ta.value.slice(0, p) + `{{${k}}}` + ta.value.slice(ta.selectionEnd || p); ta.focus(); e.target.value = ""; };
  $("#tSave").onclick = () => {
    t.name = $("#tName").value.trim(); t.channel = $("#tCh").value; t.category = $("#tCat").value; t.subject = $("#tSub").value.trim(); t.body = $("#tBody").value;
    if (!t.name || !t.body.trim()) { toast("Add a name and a message", true); return; }
    t.id = t.id || uid("tpl"); t.createdAt = t.createdAt || nowStr(); t.updatedAt = nowStr(); t.owner = t.owner || S.me;
    Store.put("templates", t); S.tplTab = t.channel; closeModal(); toast("Template saved");
  };
}
async function copyText(text, okMsg = "Copied — paste it into WhatsApp") {
  try { await navigator.clipboard.writeText(text); toast(okMsg); return true; }
  catch (e) { toast("Copy isn't allowed here — select the text and press Ctrl/Cmd+C", true); return false; }
}

// ---------- phone helpers
function waNumber(p) {
  let d = String(p || "").replace(/[^\d+]/g, ""); const plus = d.startsWith("+"); d = d.replace(/\D/g, "");
  if (!d) return "";
  if (!plus && d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (!plus && d.length === 10) d = "91" + d;
  return d;
}
function contactPoint(m, r) {
  const { person, acc } = mergeCtx(m, r);
  return { phone: person?.mobile || person?.phone || acc?.phone || "", email: person?.email || "", name: person ? personName(person) : acc?.name || "" };
}

// ---------- Send menu (WhatsApp / email) on any record
function sendMenu(el) {
  const m = el.dataset.m, id = el.dataset.id;
  const doc = DOC_MODS.includes(m);
  showMenu(el, [
    ...(doc ? [{ label: `WhatsApp with ${docWord(m)} PDF`, icon: "whatsapp", fn: () => waDoc(m, id) }] : []),
    { label: doc ? "WhatsApp message only" : "WhatsApp message", icon: "whatsapp", fn: () => openWhatsApp(m, id) },
    { label: doc ? `Email with ${docWord(m)} PDF` : "Email", icon: "mail", fn: () => openEmail(m, id, { pdf: doc }) },
  ]);
}
function logMessage(m, id, text) { if (S.readOnly) return; Store.put("notes", { id: uid("not"), module: m, recordId: id, text, by: S.me, at: nowStr() }); }
function markDocSent(m, r) {
  if (m === "invoices" && ["Created", "Approved"].includes(r.status)) saveRecord("invoices", { ...clone(r), status: "Sent" }, false);
  if (m === "quotes" && r.stage === "Draft") saveRecord("quotes", { ...clone(r), stage: "Delivered" }, false);
  if (m === "proformas" && r.status === "Draft") saveRecord("proformas", { ...clone(r), status: "Sent" }, false);
}
function openWhatsApp(m, id, opt = {}) {
  const r = byId(m, id); if (!r) return;
  const cp = contactPoint(m, r); const vals = mergeValues(m, r);
  const cats = CAT_FOR_MODULE[m] || ["General"];
  const list = templatesOf("whatsapp").sort((a, b) => (cats.indexOf(a.category) < 0 ? 99 : cats.indexOf(a.category)) - (cats.indexOf(b.category) < 0 ? 99 : cats.indexOf(b.category)));
  const first = list[0];
  const doc = DOC_MODS.includes(m); const withPdf = doc && opt.pdf;
  openModal(`<div class="mh"><h2>${ic("whatsapp")} ${withPdf ? `Send ${esc(docWord(m).toLowerCase())} to` : "WhatsApp"} ${esc(cp.name || MODULES[m].title(r))}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px">${withPdf ? `<div class="waPdf" id="waPdfStat">${ic("file")}<span class="muted">Preparing the PDF…</span></div>` : ""}<div class="fg">
      <div class="fi"><label>WhatsApp number</label><input id="waTo" value="${esc(cp.phone)}" placeholder="+91 98765 43210"></div>
      <div class="fi"><label>Template</label><select id="waTpl"><option value="">— Blank message —</option>${list.map(t => `<option value="${t.id}" ${t === first ? "selected" : ""}>${esc(t.category)} · ${esc(t.name)}</option>`).join("")}</select></div>
      <div class="fi w"><label>Message <span class="muted" style="font-weight:400">— edit anything before sending</span></label><textarea id="waText" style="min-height:240px">${esc(first ? fillTemplate(first.body, vals) : "")}</textarea></div>
      ${doc ? `<div class="fi w"><label class="chk" style="font-weight:400"><input type="checkbox" id="waMark" checked> Mark ${m === "invoices" ? "invoice as Sent" : m === "proformas" ? "proforma as Sent" : "quote as Delivered"} when I send</label></div>` : ""}
    </div>
    <p class="hint">${withPdf ? `<b>On a phone:</b> “Share PDF to WhatsApp” attaches the PDF and message in one go. <b>On a computer:</b> “Open WhatsApp” opens the chat and downloads the PDF — drag it into the chat before sending.` : `“Open WhatsApp” opens a chat with this message ready to send. ${doc ? "To include the PDF, use <b>Send on WhatsApp</b> on the record instead." : ""} Or copy the message and paste it anywhere.`}</p>
    <div class="waPreview" id="waPrev"></div></div>
    <div class="mf">${doc ? `<button class="btn" id="waPdf">${ic("download")}Download PDF</button>` : ""}<span style="flex:1"></span><button class="btn" id="waCopy">${ic("copy")}Copy message</button>${withPdf ? `<button class="btn wa" id="waShare" hidden>${ic("send")}Share PDF to WhatsApp</button>` : ""}<a class="btn ${withPdf ? "" : "pri"} wa" id="waOpen" target="_blank" rel="noopener">${ic("whatsapp")}Open WhatsApp</a></div>`);
  if (withPdf) { const tp = list.find(t => t.category === "Proformas" && m === "proformas") || list.find(t => CAT_FOR_MODULE[m] && t.category === CAT_FOR_MODULE[m][0]); if (tp) { $("#waTpl").value = tp.id; $("#waText").value = fillTemplate(tp.body, vals).replace(/I've sent the PDF to your email as well\. ?/, "The PDF is attached. "); } }
  const upd = () => {
    const n = waNumber($("#waTo").value); const txt = $("#waText").value;
    $("#waOpen").href = `https://wa.me/${n}?text=${encodeURIComponent(txt)}`;
    $("#waOpen").classList.toggle("dis", !n);
    $("#waPrev").innerHTML = `<div class="bubble">${esc(txt).replace(/\*([^*\n]+)\*/g, "<b>$1</b>").replace(/_([^_\n]+)_/g, "<i>$1</i>")}</div>`;
  };
  upd();
  $("#waTpl").onchange = e => { const t = byId("templates", e.target.value); $("#waText").value = t ? fillTemplate(t.body, vals) : ""; upd(); };
  $("#waTo").oninput = upd; $("#waText").oninput = upd;
  let logged = false;
  const after = how => {
    if (!logged) { logged = true; const tn = byId("templates", $("#waTpl").value); logMessage(m, id, `💬 WhatsApp ${how}${tn ? ` (“${tn.name}”)` : ""} to ${$("#waTo").value || "—"}:\n\n${$("#waText").value}`); if ($("#waMark")?.checked) markDocSent(m, byId(m, id)); }
  };
  $("#waCopy").onclick = async () => { if (await copyText($("#waText").value)) after("message copied"); };
  $("#waOpen").onclick = e => { if (!waNumber($("#waTo").value)) { e.preventDefault(); toast("Add a WhatsApp number first — or use Copy message", true); return; } after(withPdf ? "opened with PDF" : "message opened"); if (withPdf && !window.HEX_SHARE_PDF) downloadDocPdf(m, id); setTimeout(closeModal, 300); };
  if (withPdf) waDocWire(m, id);
  $("#waPdf") && ($("#waPdf").onclick = () => downloadDocPdf(m, id));
}

// ---------- Email (sent through the viewer's Gmail connector when available)
let _mcpP = null;
const getMcp = () => _mcpP || (_mcpP = (S.mode === "db" && window.claude?.use) ? window.claude.use("mcp").catch(() => null) : Promise.resolve(null));
function gmailErrText(e) {
  switch (e && e.code) {
    case "needs_reauth": return "Your Gmail connection has expired. Reconnect Gmail in claude.ai → Settings → Connectors, then try again.";
    case "server_not_connected": case "server_not_found": return "Gmail isn't connected to your Claude account. Add it in claude.ai → Settings → Connectors, or use “Open in mail app”.";
    case "selection_required": return "You have more than one Gmail connection — pick one when Claude asks, then try again.";
    case "approval_required": case "consent_required": return "HEX CRM needs your permission to use Gmail. Click Send again and choose Allow.";
    case "not_in_manifest": return "Gmail is turned off for this page. You can still use “Open in mail app”.";
    case "blocked_by_policy": return "Your organization doesn't allow sending through Gmail from here.";
    case "tool_error": return "Gmail refused the email: " + (e.message || "unknown reason");
    case "server_unavailable": case "upstream_error": case "cancelled": return "Gmail didn't confirm in time — the email may or may not have gone out. Check your Gmail Sent folder before sending again.";
    case "not_granted": case "capability_disabled": case "capability_removed": return "Sending through Gmail isn't available in this view. Use “Open in mail app” and attach the downloaded PDF.";
    default: return "Couldn't send through Gmail" + (e && e.message ? ": " + e.message : "") + ". Check your Gmail Sent folder before trying again.";
  }
}
async function blobToB64(blob) { return bytesToB64(new Uint8Array(await blob.arrayBuffer())); }
function openEmail(m, id, opt = {}) {
  const r = byId(m, id); if (!r) return;
  const cp = contactPoint(m, r); const vals = mergeValues(m, r);
  const cats = CAT_FOR_MODULE[m] || ["General"];
  const list = templatesOf("email").sort((a, b) => (cats.indexOf(a.category) < 0 ? 99 : cats.indexOf(a.category)) - (cats.indexOf(b.category) < 0 ? 99 : cats.indexOf(b.category)));
  const first = list[0]; const doc = DOC_MODS.includes(m);
  const atts = relRows("attachments", m, id);
  openModal(`<div class="mh"><h2>${ic("mail")} Email ${esc(cp.name || MODULES[m].title(r))}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="fg">
      <div class="fi"><label>To <span class="req">*</span></label><input id="emTo" value="${esc(cp.email)}" placeholder="name@company.com"></div>
      <div class="fi"><label>Cc</label><input id="emCc" placeholder="optional, comma-separated"></div>
      <div class="fi w"><label>Template</label><select id="emTpl"><option value="">— Blank email —</option>${list.map(t => `<option value="${t.id}" ${t === first ? "selected" : ""}>${esc(t.category)} · ${esc(t.name)}</option>`).join("")}</select></div>
      <div class="fi w"><label>Subject <span class="req">*</span></label><input id="emSub" value="${esc(first ? fillTemplate(first.subject, vals) : "")}"></div>
      <div class="fi w"><label>Message</label><textarea id="emBody" style="min-height:220px">${esc(first ? fillTemplate(first.body, vals) : "")}</textarea></div>
      <div class="fi w"><label>Attachments</label><div class="attPick">
        ${doc ? `<label class="chk"><input type="checkbox" id="emPdf" ${opt.pdf ? "checked" : ""}> ${ic("file")} ${esc(docFileName(m, r))} <span class="muted">(generated now)</span></label>` : ""}
        ${atts.map(a => `<label class="chk"><input type="checkbox" class="emAtt" value="${a.id}"> ${ic("clip")} ${esc(a.name)} <span class="muted">${fmtSize(a.size)}</span></label>`).join("")}
        ${!doc && !atts.length ? `<span class="muted">No files on this record.</span>` : ""}</div></div>
      ${doc ? `<div class="fi w"><label class="chk" style="font-weight:400"><input type="checkbox" id="emMark" checked> Mark ${m === "invoices" ? "invoice as Sent" : "quote as Delivered"} after sending</label></div>` : ""}
    </div><div id="emStatus"></div></div>
    <div class="mf"><a class="btn" id="emMailto" target="_blank" rel="noopener">${ic("mail")}Open in mail app</a>${doc ? `<button class="btn" id="emDl">${ic("download")}PDF</button>` : ""}<span style="flex:1"></span>
      ${window.HEX_CONFIG ? "" : `<button class="btn" id="emDraft">Save as Gmail draft</button>`}<button class="btn pri" id="emSend">${ic("send")}${window.HEX_CONFIG ? "Send email" : "Send via Gmail"}</button></div>`);
  const updMailto = () => { $("#emMailto").href = `mailto:${encodeURIComponent($("#emTo").value)}?cc=${encodeURIComponent($("#emCc").value)}&subject=${encodeURIComponent($("#emSub").value)}&body=${encodeURIComponent($("#emBody").value)}`; };
  updMailto(); ["#emTo", "#emCc", "#emSub", "#emBody"].forEach(s => $(s).addEventListener("input", updMailto));
  $("#emTpl").onchange = e => { const t = byId("templates", e.target.value); $("#emSub").value = t ? fillTemplate(t.subject, vals) : ""; $("#emBody").value = t ? fillTemplate(t.body, vals) : ""; updMailto(); };
  $("#emDl") && ($("#emDl").onclick = () => downloadDocPdf(m, id));
  $("#emMailto").onclick = () => { logMessage(m, id, `✉ Email opened in mail app to ${$("#emTo").value}\nSubject: ${$("#emSub").value}\n\n${$("#emBody").value}`); };
  const status = (html, err) => { $("#emStatus").innerHTML = `<div class="banner ${err ? "err" : ""}" style="border-radius:8px;margin-top:12px">${html}</div>`; };
  const go = async draft => {
    const to = $("#emTo").value.split(/[,;\s]+/).filter(Boolean), cc = $("#emCc").value.split(/[,;\s]+/).filter(Boolean);
    const bad = [...to, ...cc].find(x => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
    if (!to.length) { toast("Add who the email is going to", true); $("#emTo").focus(); return; }
    if (bad) { toast(`“${bad}” isn't a valid email address`, true); return; }
    if (!$("#emSub").value.trim()) { toast("Add a subject", true); $("#emSub").focus(); return; }
    // the CRM's own server sends it over SMTP (server/src/email.ts) when it is set up there
    if (!draft && window.HEX_EMAIL) return sendViaServer(to, cc);
    const mcp = await getMcp();
    if (!mcp) { status(S.mode === "demo" ? "Preview mode can't send email. In the live CRM this sends through your connected Gmail. Use “Open in mail app” for now." : gmailErrText({ code: "not_granted" }), true); return; }
    const btn = draft ? $("#emDraft") : $("#emSend"); btn.disabled = true; const label = btn.innerHTML; btn.innerHTML = draft ? "Saving…" : "Sending…";
    try {
      const attachments = [];
      if ($("#emPdf")?.checked) { const bytes = await buildDocPdf(m, byId(m, id)); attachments.push({ content: bytesToB64(bytes), filename: docFileName(m, r), mimeType: "application/pdf" }); }
      let total = attachments.reduce((t, a) => t + a.content.length, 0);
      for (const cb of $$(".emAtt:checked")) {
        const a = byId("attachments", cb.value); if (!a) continue;
        const blob = await (await fetch(await attUrl(a))).blob();
        const b64 = await blobToB64(blob); total += b64.length;
        if (total > 900000) { throw { code: "too_big" }; }
        attachments.push({ content: b64, filename: a.name, mimeType: a.type || blob.type || "application/octet-stream" });
      }
      const input = { to, subject: $("#emSub").value, body: $("#emBody").value, htmlBody: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.55;color:#1c2533">${esc($("#emBody").value).replace(/\n/g, "<br>")}</div>`, includeSignature: true };
      if (cc.length) input.cc = cc; if (attachments.length) input.attachments = attachments;
      await mcp.callTool("Gmail", draft ? "create_draft" : "send_message", input);
      logMessage(m, id, `✉ Email ${draft ? "saved as Gmail draft" : "sent"} to ${to.join(", ")}${cc.length ? " (cc " + cc.join(", ") + ")" : ""}\nSubject: ${$("#emSub").value}${attachments.length ? "\nAttachments: " + attachments.map(a => a.filename).join(", ") : ""}\n\n${$("#emBody").value}`);
      if (!draft && $("#emMark")?.checked) markDocSent(m, byId(m, id));
      closeModal(); toast(draft ? "Draft saved in Gmail" : "Email sent ✓");
    } catch (e) {
      console.warn("gmail", e);
      status(e && e.code === "too_big" ? "Those attachments are too large to send from here (about 650 KB in total). Untick some files, or send them from Gmail directly." : esc(gmailErrText(e)), true);
      btn.disabled = false; btn.innerHTML = label;
    }
  };
  // Sends exactly what is in the dialog (To, Cc, Subject, Message, ticked files) through the server.
  // Success is shown only once the mail server has accepted the email.
  let sending = false;
  const sendViaServer = async (to, cc) => {
    if (sending) return;
    if (!$("#emBody").value.trim()) { toast("Write a message", true); $("#emBody").focus(); return; }
    const btn = $("#emSend"), label = btn.innerHTML;
    sending = true; btn.disabled = true; btn.innerHTML = "Sending…"; $("#emStatus").innerHTML = "";
    const subject = $("#emSub").value, message = $("#emBody").value;
    const done = () => { sending = false; btn.disabled = false; btn.innerHTML = label; };
    if (!(await window.HEX_EMAIL.enabled())) {
      status("Sending email isn't set up on the server yet — an Admin needs to add the SMTP settings. Use “Open in mail app” for now.", true);
      done(); return;
    }
    const attachments = [];
    try {
      if ($("#emPdf")?.checked) { const bytes = await buildDocPdf(m, byId(m, id)); attachments.push({ content: bytesToB64(bytes), filename: docFileName(m, r), contentType: "application/pdf" }); }
      let total = attachments.reduce((t, a) => t + a.content.length, 0);
      for (const cb of $$(".emAtt:checked")) {
        const a = byId("attachments", cb.value); if (!a) continue;
        const blob = await (await fetch(await attUrl(a))).blob();
        const b64 = await blobToB64(blob); total += b64.length;
        if (total > 4_000_000) throw { code: "too_big", message: "Those attachments are too large to send from here (about 3 MB in total). Untick some files." };
        attachments.push({ content: b64, filename: a.name, contentType: a.type || blob.type || "application/octet-stream" });
      }
      const res = await window.HEX_EMAIL.send({ recipientEmail: to, cc, subject, message, attachments, relatedModule: m, relatedRecordId: id });
      logMessage(m, id, `✉ Email sent to ${res.accepted.join(", ")}${cc.length ? " (cc " + cc.join(", ") + ")" : ""}${res.rejected.length ? "\nNot accepted by the mail server: " + res.rejected.join(", ") : ""}\nSubject: ${subject}${attachments.length ? "\nAttachments: " + attachments.map(a => a.filename).join(", ") : ""}\n\n${message}`);
      if ($("#emMark")?.checked) markDocSent(m, byId(m, id));
      closeModal();
      if (res.rejected.length) toast(`Email sent, but the mail server refused: ${res.rejected.join(", ")}`, true); else toast("Email sent ✓");
    } catch (e) {
      const why = (e && e.message) || "The email couldn't be sent.";
      if (!(e && e.code === "too_big")) logMessage(m, id, `✉ Email NOT sent to ${to.join(", ")}${cc.length ? " (cc " + cc.join(", ") + ")" : ""}\nSubject: ${subject}\nReason: ${why}`);
      status(esc(why), true); done();
    }
  };
  $("#emSend").onclick = () => go(false); $("#emDraft") && ($("#emDraft").onclick = () => go(true));
}

// ---------- quote / invoice: totals view, preview, PDF, payments
function renderPayments(r) {
  if (!canViewSub("invoices.payments")) return "";
  const ps = (r.payments || []).map((p, i) => [p, i]).sort((a, b) => String(b[0].date).localeCompare(String(a[0].date)));
  const canPay = !S.readOnly && !isMarketing() && (canCreateSub("invoices.payments") || canEditSub("invoices.payments"));
  const canDel = !S.readOnly && canDeleteSub("invoices.payments") && (isManagerUp() || r.owner === S.me);
  return `<div class="card sec" id="rel-payments"><div class="cardH"><h3>Payments</h3><span class="pill">${ps.length}</span><span class="sp"></span>
    <span class="muted" style="font-size:12.5px">Paid ${money(paidOf(r))} · Balance ${money(Math.max(0, balanceOf(r)))}</span>
    ${canPay && invStatus(r) !== "Paid" && r.status !== "Cancelled" ? `<button class="btn sm" data-act="recordPayment" data-id="${r.id}">${ic("plus")}Record payment</button>` : ""}</div>
    ${ps.length ? `<div class="tblWrap"><table class="t"><thead><tr><th class="nos">Date</th><th class="nos num">Amount</th><th class="nos">Mode</th><th class="nos">Reference</th><th class="nos">Recorded by</th><th class="nos"></th></tr></thead><tbody>
    ${ps.map(([p, i]) => `<tr><td>${esc(fmtDate(p.date))}</td><td class="num"><b>${money(p.amount)}</b></td><td>${pill(p.mode)}</td><td>${esc(p.ref || "—")}</td><td>${ownerChip(p.by)}</td><td>${canDel ? `<button class="iconBtn" data-act="delPayment" data-id="${r.id}" data-i="${i}" aria-label="Delete payment">${ic("trash")}</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="cardB muted">No payments recorded yet.</div>`}</div>`;
}
const PAY_MODES = ["UPI", "Bank transfer (NEFT/RTGS/IMPS)", "Cash", "Cheque", "Card", "Other"];
async function downloadDocPdf(m, id) {
  const r = byId(m, id); if (!r) return;
  toast("Preparing PDF…");
  let bytes; try { bytes = await buildDocPdf(m, r); } catch (e) { console.error(e); toast("Couldn't build the PDF", true); return; }
  if (await saveFile(docFileName(m, r), new Blob([bytes], { type: "application/pdf" }), "application/pdf")) toast("PDF downloaded");
}
// shares the PDF file through the device's share sheet (WhatsApp, Mail, Drive…); falls back to a download
async function shareDocPdf(m, id) {
  const r = byId(m, id); if (!r) return;
  let file; try { file = await sharePdfFile(m, id); } catch (e) { console.error(e); toast("Couldn't build the PDF", true); return; }
  const canShare = (() => { try { return !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { return false; } })();
  if (canShare) {
    try { await navigator.share({ files: [file], title: file.name, text: `${docWord(m)} ${r.number || ""}` }); logMessage(m, id, `📤 ${docWord(m)} PDF shared · ${r.number || ""}`); return; }
    catch (e) { if (e && e.name === "AbortError") return; console.warn(e); }
  }
  if (window.HEX_SHARE_PDF) {
    try { const url = await window.HEX_SHARE_PDF(file); if (url && await copyText(url)) { toast("Share link copied — valid for 30 days"); return; } } catch (e) { console.warn(e); }
  }
  if (await saveFile(file.name, file, "application/pdf")) toast("Sharing isn't available on this device — the PDF was downloaded instead");
}
function docPreview(m, id) {
  const r = byId(m, id); if (!r) return;
  ensureInvoiceStyles();
  openModal(`<div class="mh"><h2>${esc(MODULES[m].one)} preview</h2>${m === "invoices" ? pill(invStatus(r)) : ""}<span class="sp"></span><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="hxPreview" id="pvDoc">${renderInvoiceHtml(invoiceData(m, r))}</div></div>
    <div class="mf"><button class="btn pri" id="pvPdf">${ic("download")}Download PDF</button><button class="btn" id="pvShare">${ic("send")}Share PDF</button><span style="flex:1"></span><button class="btn" id="pvMail">${ic("mail")}Email with PDF</button><button class="btn wa" id="pvWa">${ic("whatsapp")}Send on WhatsApp</button></div>`);
  fitInvoicePreview($("#pvDoc"));
  $("#pvPdf").onclick = () => downloadDocPdf(m, id);
  $("#pvShare").onclick = () => shareDocPdf(m, id);
  $("#pvWa").onclick = () => { closeModal(); waDoc(m, id); };
  $("#pvMail").onclick = () => { closeModal(); openEmail(m, id, { pdf: true }); };
}

// ---------- attachments (stored as artifact assets; demo mode keeps them in memory)
let _assetsP = null;
const getAssets = () => _assetsP || (_assetsP = (S.mode === "db" && window.claude?.use) ? window.claude.use("assets").catch(() => null) : Promise.resolve(null));
// Only real web or in-memory links: a stored "javascript:" link must never run.
const safeLink = u => (typeof u === "string" && /^(https?:|blob:)/i.test(u.trim()) ? u : "");
async function attUrl(a) { return safeLink(a.url) || (window.HEX_SIGN ? await window.HEX_SIGN(a.assetId) : "/_blob/" + a.assetId); }
const fmtSize = b => !b ? "" : b < 1024 ? b + " B" : b < 1048576 ? (b / 1024).toFixed(0) + " KB" : (b / 1048576).toFixed(1) + " MB";
const ASSET_TYPES = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", csv: "text/csv", txt: "text/plain", md: "text/markdown", json: "application/json", mp4: "video/mp4", webm: "video/webm" };
function renderAttachments(pm, rec) {
  const list = relRows("attachments", pm, rec.id);
  const can = (S.mode === "demo" || S.assetsOk) && (canCreate(pm) || canEdit(pm, rec));
  const canDel = !S.readOnly && isAdmin(); // only an Admin deletes files (migration 0013)
  return `<div class="card sec" id="rel-attachments"><div class="cardH"><h3>Attachments</h3><span class="pill">${list.length}</span><span class="sp"></span>
    ${can ? `<label class="btn sm">${ic("upload")}Attach file<input type="file" hidden multiple data-change="attUpload" data-m="${pm}" data-id="${rec.id}"></label>` : `<span class="muted" style="font-size:12px">Only permitted editors can attach files</span>`}</div>
    ${list.length ? `<div class="mini cardB">${list.map(a => `<div class="row">${ic(/^image\//.test(a.type) ? "eye" : "file")}<span class="sp">${window.HEX_SIGN ? `<a data-act="openAtt" data-id="${a.id}">${esc(a.name)}</a>` : `<a href="${esc(safeLink(a.url) || "/_blob/" + encodeURIComponent(a.assetId || ""))}" target="_blank" rel="noopener">${esc(a.name)}</a>`}<br><small class="muted">${fmtSize(a.size)} · ${esc(a.by)} · ${esc(fmtAgo(a.at))}</small></span>${canDel ? `<button class="iconBtn" data-act="delAtt" data-id="${a.id}" aria-label="Delete file">${ic("trash")}</button>` : ""}</div>`).join("")}</div>`
      : `<div class="cardB muted">No files yet. Attach PDFs, images, CSV or text files (up to 20 MB each) — signed POs, KYC documents, proposals.</div>`}</div>`;
}
async function uploadAttachments(el) {
  const m = el.dataset.m, id = el.dataset.id; const files = [...el.files]; el.value = "";
  if (!files.length || !guard()) return;
  const assets = S.mode === "db" ? await getAssets() : null;
  for (const f of files) {
    const ext = (f.name.split(".").pop() || "").toLowerCase(); const type = ASSET_TYPES[ext] || f.type;
    if (!Object.values(ASSET_TYPES).includes(type)) { toast(`“${f.name}”: only PDF, images, video, CSV, text or JSON files can be attached`, true); continue; }
    try {
      let rec = { id: uid("att"), module: m, recordId: id, name: f.name, size: f.size, type, by: S.me, at: nowStr() };
      if (S.mode === "demo") rec.url = URL.createObjectURL(f);
      else { if (!assets) { toast("Uploading isn't available for you here", true); return; } toast(`Uploading ${f.name}…`); const res = await assets.upload(f, { type }); rec.assetId = res.id; rec.size = res.sizeBytes; }
      Store.put("attachments", rec);
      if (type === "application/pdf" || /\.pdf$/i.test(f.name)) Store.put("notes", { id: uid("not"), module: m, recordId: id, kind: "attachment", text: `📄 PDF attached: ${f.name}\nAttached by: ${S.me}\nDate & Time: ${fmtDT(rec.at)}`, by: S.me, at: rec.at });
      toast(`Attached ${f.name}`);
    } catch (e) {
      console.warn(e);
      const msg = { too_large: "is too large (20 MB max)", unsupported_type: "is a file type that can't be stored", quota_or_state: "couldn't be stored — storage is full", rate_limited: "— too many uploads, wait a moment" }[e && e.code] || "couldn't be uploaded";
      toast(`“${f.name}” ${msg}`, true);
    }
  }
}
async function deleteAttachment(attId) {
  const a = byId("attachments", attId); if (!a || !guard()) return;
  confirmBox("Delete file?", `“${esc(a.name)}” will be permanently removed.`, async () => {
    Store.del("attachments", attId);
    if (a.assetId) { const assets = await getAssets(); try { await assets?.delete(a.assetId); } catch (e) { console.warn(e); } }
    toast("File deleted");
  });
}

/* =====================================================================
   HEX CRM — automation (workflows, assignment, scoring, web forms),
   settings (company, users & roles, pipelines, custom fields), forecasts
   ===================================================================== */
const OPS = ["is", "is not", "contains", "is empty", "is not empty", ">", "<"];
const ruleFields = m => MODULES[m].fields.filter(f => !["items", "textarea", "related", "auto"].includes(f.t) && !f.ro);
function valueInput(m, field, v, attrs) {
  const f = fieldOf(m, field);
  const opts = f && (f.t === "select" ? f.o : f.t === "owner" ? S.settings.users : f.t === "stage" ? allStageNames() : f.t === "bool" ? ["Yes", "No"] : null);
  return opts ? `<select ${attrs}>${opts.map(o => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>` : `<input ${attrs} value="${esc(v ?? "")}" placeholder="value">`;
}
const canEditAuto = () => isManagerUp() && !S.readOnly;

// ---------- Automation page with tabs
function renderAutomation() {
  const tabs = [["workflows", "Workflow Rules"], ["assign", "Assignment Rules"], ["scoring", "Scoring Rules"], ["webforms", "Web Forms"]].filter(([k]) => canViewSub("automation." + k));
  if (!tabs.length) return `<div class="card empty"><b>No automation tabs enabled</b>Ask your Admin for access.</div>`;
  const tab = tabs.some(([k]) => k === S.autoTab) ? S.autoTab : tabs[0][0];
  S.autoTab = tab;
  const body = tab === "assign" ? renderAssign() : tab === "scoring" ? renderScoring() : tab === "webforms" ? renderWebForms() : renderWorkflows();
  return `<div class="ph"><h1>Automation</h1>${isManagerUp() ? "" : `<span class="pill amber">View only — ask a Manager or Admin to change rules</span>`}</div>
    <div class="card" style="margin-bottom:14px"><div class="tabs">${tabs.map(([k, l]) => `<button class="${tab === k ? "on" : ""}" data-act="autoTab" data-v="${k}">${l}</button>`).join("")}</div></div>${body}`;
}

// ---------- assignment rules
function renderAssign() {
  const users = S.settings.users || [];
  const canEd = canEditAuto() && (canCreateSub("automation.assign") || canEditSub("automation.assign"));
  return ASSIGN_MODULES.map(m => {
    const c = assignCfg(m); const pool = (c.users || []).filter(u => users.includes(u) && isUserActive(u)); const nextUser = pool.length ? pool[(Number(c.next) || 0) % pool.length] : "";
    return `<div class="card sec"><div class="cardH"><h3>New ${esc(MODULES[m].label.toLowerCase())}</h3><span class="pill ${c.mode === "off" ? "" : "green"}">${c.mode === "off" ? "Off" : c.mode === "rules" ? "Rules + round robin" : "Round robin"}</span><span class="sp"></span>${nextUser && c.mode !== "off" ? `<span class="muted" style="font-size:12.5px">Next in line: <b>${esc(nextUser)}</b></span>` : ""}${canEd ? `<button class="btn sm" data-act="editAssign" data-m="${m}">${ic("edit")}Edit</button>` : ""}</div>
      <div class="cardB"><div class="rule">${c.mode === "off" ? `New ${esc(MODULES[m].label.toLowerCase())} are owned by whoever creates them.` : `${(c.rules || []).length ? `First, matching rules decide: ${(c.rules || []).map(x => `<div>• if <code>${esc(fieldOf(m, x.field)?.l || x.field)}</code> ${esc(x.op)} <code>${esc(x.value)}</code> → <b>${esc(x.user)}</b></div>`).join("")}Otherwise, records` : "Records"} rotate between <b>${pool.map(esc).join(", ") || "nobody yet"}</b>.`}</div>
      <p class="hint" style="margin-bottom:0">Applies to records created from forms (choose “Auto-assign” as owner), web forms and CSV imports without an owner column.</p></div></div>`;
  }).join("");
}
function assignForm(m) {
  if (!guard() || !needRole(isManagerUp)) return;
  if (!canCreateSub("automation.assign") && !canEditSub("automation.assign")) { toast("You don't have permission to edit assignment rules.", true); return; }
  const c = clone(assignCfg(m)); c.rules = c.rules || []; c.users = c.users || [];
  const draw = () => {
    $("#asBody").innerHTML = `<div class="fi"><label>Mode</label><select id="asMode"><option value="off" ${c.mode === "off" ? "selected" : ""}>Off — creator owns the record</option><option value="roundrobin" ${c.mode === "roundrobin" ? "selected" : ""}>Round robin between selected users</option><option value="rules" ${c.mode === "rules" ? "selected" : ""}>Rules first, then round robin</option></select></div>
      <div class="fsec">Users in rotation</div><div class="chkGrid">${(S.settings.users || []).map(u => `<label class="chk"><input type="checkbox" class="asU" value="${esc(u)}" ${c.users.includes(u) ? "checked" : ""}> ${avatar(u)} ${esc(u)} <span class="muted">${esc(roleOf(u))}</span></label>`).join("")}</div>
      <div class="fsec">Rules (checked top to bottom)</div>
      ${c.rules.map((x, i) => `<div class="act" style="grid-template-columns:1fr 110px 1fr 1fr auto"><select data-ri="${i}" data-rf="field">${ruleFields(m).map(f => `<option value="${f.k}" ${f.k === x.field ? "selected" : ""}>${esc(f.l)}</option>`).join("")}</select><select data-ri="${i}" data-rf="op">${OPS.map(o => `<option ${o === x.op ? "selected" : ""}>${o}</option>`).join("")}</select>${valueInput(m, x.field, x.value, `data-ri="${i}" data-rf="value"`)}<select data-ri="${i}" data-rf="user">${(S.settings.users || []).map(u => `<option ${u === x.user ? "selected" : ""}>${esc(u)}</option>`).join("")}</select><button class="iconBtn" data-rdel="${i}" aria-label="Remove rule">${ic("trash")}</button></div>`).join("") || `<p class="hint">No rules — everyone in the rotation gets an equal share.</p>`}
      <button class="btn sm" id="asAdd">${ic("plus")}Add rule</button>`;
    const sync = () => { c.mode = $("#asMode").value; c.users = $$(".asU:checked").map(x => x.value); $$("[data-ri]").forEach(el => { c.rules[+el.dataset.ri][el.dataset.rf] = el.value; }); };
    $("#asAdd").onclick = () => { sync(); c.rules.push({ field: m === "leads" ? "leadSource" : "priority", op: "is", value: "", user: (S.settings.users || [])[0] }); draw(); };
    $$("[data-rdel]").forEach(b => b.onclick = () => { sync(); c.rules.splice(+b.dataset.rdel, 1); draw(); });
    $$("[data-rf=field]").forEach(el => el.onchange = () => { sync(); c.rules[+el.dataset.ri].value = ""; draw(); });
    modalState.sync = sync;
  };
  openModal(`<div class="mh"><h2>Assignment rules · ${esc(MODULES[m].label)}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div><div class="mb" id="asBody" style="padding-top:14px"></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="asSave">Save</button></div>`);
  draw();
  $("#asSave").onclick = () => { modalState.sync(); if (c.mode !== "off" && !c.users.length && !c.rules.length) { toast("Pick at least one user for the rotation", true); return; } S.settings.assign = { ...(S.settings.assign || {}), [m]: c }; Store.saveSettings(); closeModal(); toast("Assignment rules saved"); };
}

// ---------- scoring rules
function renderScoring() {
  const m = S.scoreMod || "leads"; const rules = (S.settings.scoring || []).filter(x => x.module === m);
  const top = vis(m).map(r => [r, scoreOf(m, r)]).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const canEd = canEditAuto() && (canCreateSub("automation.scoring") || canEditSub("automation.scoring"));
  return `<div class="ph"><div class="seg">${SCORE_MODULES.map(k => `<button class="${k === m ? "on" : ""}" data-act="scoreMod" data-v="${k}">${MODULES[k].label}</button>`).join("")}</div><span class="sp"></span>${canEd ? `<button class="btn pri" data-act="editScoring" data-m="${m}">${ic("edit")}Edit rules</button>` : ""}</div>
    <div class="grid2"><div class="card"><div class="cardH"><h3>Rules for ${esc(MODULES[m].label)}</h3><span class="pill">${rules.length}</span></div><div class="cardB mini">
      ${rules.map(x => `<div class="row"><span class="sp">If <code>${esc(fieldOf(m, x.field)?.l || x.field)}</code> ${esc(x.op)} ${["is empty", "is not empty"].includes(x.op) ? "" : `<code>${esc(x.value)}</code>`}</span><b style="color:${Number(x.points) < 0 ? "var(--bad)" : "var(--ok)"}">${Number(x.points) > 0 ? "+" : ""}${Number(x.points)}</b></div>`).join("") || `<div class="muted">No scoring rules yet. Add rules to rank your ${esc(MODULES[m].label.toLowerCase())} by how promising they are.</div>`}</div></div>
    <div class="card"><div class="cardH"><h3>Highest scores now</h3></div><div class="cardB mini">${rules.length ? top.map(([r, s]) => `<div class="row"><span class="sp">${showVal(m, r, "_title")}<br><small class="muted">${esc(MODULES[m].sub(r))}</small></span>${scoreChip(s)}</div>`).join("") : `<div class="muted">Scores appear once rules exist.</div>`}</div></div></div>
    <p class="hint">Each record's score is the sum of the points of every rule it matches, and updates instantly when the record changes. Green ★ = 50+, amber = 20+.</p>`;
}
function scoringForm(m) {
  if (!guard() || !needRole(isManagerUp)) return;
  if (!canCreateSub("automation.scoring") && !canEditSub("automation.scoring")) { toast("You don't have permission to edit scoring rules.", true); return; }
  let rules = clone((S.settings.scoring || []).filter(x => x.module === m));
  const draw = () => {
    $("#scBody").innerHTML = rules.map((x, i) => `<div class="act" style="grid-template-columns:1fr 110px 1fr 90px auto"><select data-ri="${i}" data-rf="field">${ruleFields(m).map(f => `<option value="${f.k}" ${f.k === x.field ? "selected" : ""}>${esc(f.l)}</option>`).join("")}</select><select data-ri="${i}" data-rf="op">${OPS.map(o => `<option ${o === x.op ? "selected" : ""}>${o}</option>`).join("")}</select>${valueInput(m, x.field, x.value, `data-ri="${i}" data-rf="value"`)}<input type="number" data-ri="${i}" data-rf="points" value="${esc(x.points)}" title="Points (use minus for negative)"><button class="iconBtn" data-rdel="${i}" aria-label="Remove rule">${ic("trash")}</button></div>`).join("") + `<button class="btn sm" id="scAdd">${ic("plus")}Add rule</button>`;
    const sync = () => $$("[data-ri]").forEach(el => { rules[+el.dataset.ri][el.dataset.rf] = el.dataset.rf === "points" ? Number(el.value) || 0 : el.value; });
    $("#scAdd").onclick = () => { sync(); rules.push({ module: m, field: ruleFields(m)[0].k, op: "is", value: "", points: 10 }); draw(); };
    $$("[data-rdel]").forEach(b => b.onclick = () => { sync(); rules.splice(+b.dataset.rdel, 1); draw(); });
    $$("[data-rf=field]").forEach(el => el.onchange = () => { sync(); rules[+el.dataset.ri].value = ""; draw(); });
    modalState.sync = sync;
  };
  openModal(`<div class="mh"><h2>Scoring rules · ${esc(MODULES[m].label)}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div><div class="mb" style="padding-top:14px"><p class="hint" style="margin-top:0">Field · condition · value · points. Use negative points for bad signs (e.g. Junk lead −50).</p><div id="scBody"></div></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="scSave">Save rules</button></div>`);
  draw();
  $("#scSave").onclick = () => { modalState.sync(); S.settings.scoring = [...(S.settings.scoring || []).filter(x => x.module !== m), ...rules.filter(x => x.field).map(x => ({ ...x, module: m }))]; Store.saveSettings(); closeModal(); toast("Scoring rules saved"); };
}

// ---------- web forms (web-to-lead)
const wfNorm = f => { if (!f) return f; const fix = a => [...new Set((a || []).map(k => k === "firstName" || k === "lastName" ? "fullName" : k))]; return { ...f, fields: fix(f.fields), required: fix(f.required) }; };
// where embedded forms post: this site's own /api/web-form unless Settings names another address
const wfLocal = () => /^(localhost|127\.|\[::1\])/.test(location.hostname);
const wfEndpoint = () => S.settings.webFormEndpoint || `${location.origin}/api/web-form`;
const WF_FIELDS = () => MODULES.leads.fields.filter(f => !["owner", "auto", "lookup"].includes(f.t) && !["leadStatus", "rating", "campaignId"].includes(f.k));
function renderWebForms() {
  const forms = S.data.webforms;
  const endpoint = S.settings.webFormEndpoint || !wfLocal();
  const canCr = canEditAuto() && canCreateSub("automation.webforms");
  const canEd = canEditAuto() && canEditSub("automation.webforms");
  const canDl = canDeleteSub("automation.webforms");
  return `<div class="ph"><div class="muted">Put a form on your website; every submission becomes a new lead, auto-assigned and scored.</div><span class="sp"></span>${canCr ? `<button class="btn pri" data-act="wfNewForm">${ic("plus")}Create Web Form</button>` : ""}</div>
    ${endpoint ? "" : `<div class="banner" style="border-radius:8px;margin-bottom:14px">Your website can send submissions here once HEX CRM is deployed (e.g. on Vercel) — until then, use <b>Preview & test</b> to try a form, and the <b>Embed code</b> is ready to paste.</div>`}
    <div class="card">${forms.map(f => {
      const subs = S.data.leads.filter(l => l.webFormId === f.id).length;
      return `<div class="wf">${ic("form")}<div class="body"><div class="t">${esc(f.name)}</div><div class="rule">${(f.fields || []).length} fields · lead source <code>${esc(f.source || "Web Form")}</code>${f.campaignId ? ` · campaign <code>${esc(lookupName("campaigns", f.campaignId))}</code>` : ""} · ${subs} lead${subs === 1 ? "" : "s"} captured</div></div>
        <button class="btn sm" data-act="wfTest" data-id="${f.id}">${ic("eye")}Preview & test</button><button class="btn sm" data-act="wfEmbed" data-id="${f.id}">${ic("copy")}Embed code</button>${canEd ? `<button class="btn sm" data-act="wfEditForm" data-id="${f.id}">${ic("edit")}Edit</button>` : ""}${canDl ? `<button class="iconBtn" data-act="wfDelForm" data-id="${f.id}" aria-label="Delete form">${ic("trash")}</button>` : ""}</div>`;
    }).join("") || `<div class="empty"><b>No web forms yet</b>Create a “Contact us” form for your website in a minute.</div>`}</div>`;
}
function webFormForm(existing) {
  if (!guard() || !needRole(isManagerUp)) return;
  if (existing ? !canEditSub("automation.webforms") : !canCreateSub("automation.webforms")) { toast("You don't have permission to modify web forms.", true); return; }
  const f = existing ? wfNorm(clone(existing)) : { name: "Website enquiry form", fields: ["fullName", "company", "email", "phone", "description"], required: ["fullName", "email"], source: "Web Form", campaignId: "", button: "Send enquiry", thanks: "Thank you! Our team will get in touch within one business day." };
  openModal(`<div class="mh"><h2>${existing ? "Edit" : "Create"} Web Form</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="fg">
      <div class="fi w"><label>Form name <span class="req">*</span></label><input id="wfName" value="${esc(f.name)}"></div>
      <div class="fi"><label>Lead source for submissions</label><select id="wfSrc">${LEAD_SOURCES.map(s => `<option ${s === f.source ? "selected" : ""}>${s}</option>`).join("")}</select></div>
      <div class="fi"><label>Campaign (optional)</label><select id="wfCmp">${optionsFor("campaigns", f.campaignId)}</select></div>
      <div class="fi"><label>Button text</label><input id="wfBtn" value="${esc(f.button)}"></div>
      <div class="fi"><label>Thank-you message</label><input id="wfThx" value="${esc(f.thanks)}"></div></div>
      <div class="fsec">Fields on the form</div>
      <table class="items"><thead><tr><th>Show</th><th>Field</th><th>Required</th></tr></thead><tbody>${WF_FIELDS().map(x => `<tr><td><input type="checkbox" class="wfF" value="${x.k}" ${f.fields.includes(x.k) ? "checked" : ""} ${x.k === "fullName" ? "checked disabled" : ""}></td><td>${esc(x.k === "description" ? "Message" : x.l)}</td><td><input type="checkbox" class="wfR" value="${x.k}" ${f.required.includes(x.k) ? "checked" : ""} ${x.k === "fullName" ? "checked disabled" : ""}></td></tr>`).join("")}</tbody></table>
      <p class="hint">Full name is always required, because every lead needs one. New leads follow your Assignment Rules, so the right salesperson gets them.</p></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="wfSave">Save form</button></div>`);
  $("#wfSave").onclick = () => {
    f.name = $("#wfName").value.trim(); if (!f.name) { toast("Give the form a name", true); return; }
    f.fields = $$(".wfF").filter(x => x.checked).map(x => x.value); f.required = $$(".wfR").filter(x => x.checked).map(x => x.value).filter(k => f.fields.includes(k));
    ["fullName"].forEach(k => { if (!f.fields.includes(k)) f.fields.push(k); if (!f.required.includes(k)) f.required.push(k); });
    f.source = $("#wfSrc").value; f.campaignId = $("#wfCmp").value; f.button = $("#wfBtn").value || "Submit"; f.thanks = $("#wfThx").value;
    f.id = f.id || uid("wfm"); f.createdAt = f.createdAt || nowStr(); f.updatedAt = nowStr();
    Store.put("webforms", f); closeModal(); toast("Web form saved");
  };
}
function submitWebForm(f, values) {
  const rec = { ...values, leadSource: f.source || "Web Form", leadStatus: "Not Contacted", campaignId: f.campaignId || "", webFormId: f.id, country: values.country || "India" };
  return saveRecord("leads", rec, true, { auto: true, createdMsg: `Captured from web form “${f.name}”` });
}
function webFormTest(id) {
  const f = wfNorm(byId("webforms", id)); if (!f) return;
  const fl = f.fields.map(k => fieldOf("leads", k)).filter(Boolean);
  openModal(`<div class="mh"><h2>Preview · ${esc(f.name)}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px;background:#eef1f6"><form class="webform" id="wfPrev" novalidate><h3>${esc(f.name)}</h3>${fl.map(x => `<div class="fi ${x.t === "textarea" ? "w" : ""}"><label>${esc(x.k === "description" ? "Message" : x.l)}${f.required.includes(x.k) ? ' <span class="req">*</span>' : ""}</label>${x.t === "textarea" ? `<textarea name="${x.k}"></textarea>` : x.t === "select" ? `<select name="${x.k}"><option value=""></option>${x.o.map(o => `<option>${esc(o)}</option>`).join("")}</select>` : `<input name="${x.k}" type="${x.t === "email" ? "email" : x.t === "phone" ? "tel" : ["number", "currency"].includes(x.t) ? "number" : "text"}">`}</div>`).join("")}
      <button class="btn pri" type="submit">${esc(f.button || "Submit")}</button></form>
      <p class="hint">This is how the form looks on your site. Submitting here creates a real lead, so you can check assignment, scoring and workflow rules end to end.</p></div>`, "sm");
  $("#wfPrev").onsubmit = e => {
    e.preventDefault(); if (!guard()) return;
    const vals = {}; let bad = "";
    for (const x of fl) { const el = e.target.elements[x.k]; let v = el.value.trim(); if (["number", "currency"].includes(x.t)) v = v === "" ? null : Number(v); vals[x.k] = v; if (f.required.includes(x.k) && (v === "" || v == null)) bad = bad || x.l; if (x.t === "email" && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) bad = bad || "a valid email"; }
    if (bad) { toast(`Please fill in ${bad}`, true); return; }
    const lead = submitWebForm(f, vals); closeModal();
    toast(`${f.thanks || "Submitted"} — lead created for ${lead.owner}`); openRecord("leads", lead.id);
  };
}
function webFormEmbed(id) {
  const f = wfNorm(byId("webforms", id)); if (!f) return;
  const ep = wfEndpoint();
  const fl = f.fields.map(k => fieldOf("leads", k)).filter(Boolean);
  const inputs = fl.map(x => {
    const req = f.required.includes(x.k) ? " required" : ""; const lab = esc(x.k === "description" ? "Message" : x.l);
    const tag = x.t === "textarea" ? `<textarea name="${x.k}" rows="4"${req}></textarea>` : `<input name="${x.k}" type="${x.t === "email" ? "email" : x.t === "phone" ? "tel" : "text"}"${req}>`;
    return `  <label style="display:block;margin:0 0 12px">${lab}${req ? " *" : ""}<br>\n    ${tag.replace(/>$/, ' style="width:100%;padding:8px;border:1px solid #ccc;border-radius:6px">')}\n  </label>`;
  }).join("\n");
  const code = `\x3c!-- HEX CRM web form: ${String(f.name || "").replace(/-->|<|>/g, "")} -->
<form id="hexcrm-${f.id}" style="max-width:480px;font-family:Arial,sans-serif">
${inputs}
  <input type="text" name="website_url" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px">
  <button type="submit" style="background:#86176f;color:#fff;border:0;padding:10px 18px;border-radius:6px;cursor:pointer">${esc(f.button || "Submit")}</button>
  <p class="hexcrm-msg" style="display:none;color:#1f9d61"></p>
</form>
\x3cscript>
document.getElementById("hexcrm-${f.id}").addEventListener("submit", function (e) {
  e.preventDefault();
  var form = e.target, data = {};
  new FormData(form).forEach(function (v, k) { data[k] = v; });
  fetch("${ep}?form=${f.id}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
    .then(function (r) { if (!r.ok) throw new Error(); var m = form.querySelector(".hexcrm-msg"); m.textContent = ${JSON.stringify(f.thanks || "Thank you!").replace(/</g, "\\u003c")}; m.style.display = "block"; form.reset(); })
    .catch(function () { alert("Sorry, something went wrong. Please try again."); });
});
\x3c/script>`;
  openModal(`<div class="mh"><h2>Embed code · ${esc(f.name)}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px">${S.settings.webFormEndpoint || !wfLocal() ? "" : `<div class="banner" style="border-radius:8px;margin-bottom:10px">This code points at your computer. Copy it again from the deployed site (e.g. your Vercel address) to get the live address.</div>`}
    <p class="hint" style="margin-top:0">Paste this into any page of your website (WordPress: add a “Custom HTML” block). It includes a hidden spam trap.</p>
    <div class="fi"><textarea id="emb" readonly style="min-height:300px;font-family:ui-monospace,monospace;font-size:12px">${esc(code)}</textarea></div></div>
    <div class="mf"><button class="btn pri" id="embCopy">${ic("copy")}Copy code</button></div>`);
  $("#embCopy").onclick = () => copyText(code, "Embed code copied");
}

// ---------- Settings page with tabs
function renderSettings() {
  const tabs = [["company", "Company & invoicing"], ["users", "Users & roles"], ["pipelines", "Pipelines"], ["fields", "Custom fields"], ["data", "Data"]].filter(([k]) => canViewSub("settings." + k));
  if (!tabs.length) return `<div class="card empty"><b>No settings tabs enabled</b>Ask your Admin for access.</div>`;
  const tab = tabs.some(([k]) => k === S.setTab) ? S.setTab : tabs[0][0];
  S.setTab = tab;
  const body = { company: setCompany, users: setUsers, pipelines: setPipelines, fields: setFields, data: setData }[tab]();
  return `<div class="ph"><h1>Settings</h1>${isAdmin() ? "" : `<span class="pill amber">${esc(myRole())} — some settings are Admin-only</span>`}</div>
    <div class="card" style="margin-bottom:14px"><div class="tabs">${tabs.map(([k, l]) => `<button class="${tab === k ? "on" : ""}" data-act="setTab" data-v="${k}">${l}</button>`).join("")}</div></div>${body}`;
}
const IN_STATES = ["Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh", "Chhattisgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal"];
// languages a teammate can speak, most spoken first (keep in step with LANGUAGES in server/src/api.ts)
const LANGUAGES = ["English", "Hindi", "Bengali", "Marathi", "Telugu", "Tamil", "Gujarati", "Urdu", "Kannada", "Odia",
  "Malayalam", "Punjabi", "Assamese", "Maithili", "Bhojpuri", "Rajasthani", "Bhili", "Santali", "Kashmiri", "Nepali",
  "Gondi", "Sindhi", "Konkani", "Dogri", "Khandeshi", "Kurukh", "Tulu", "Manipuri", "Bodo", "Khasi"];
// the languages people in each state speak, the most common first: a lead goes to reps who speak the
// first of these that anyone on the team speaks (Leads → Auto-assign)
const STATE_LANGS = {
  "Andaman and Nicobar Islands": ["Hindi", "Bengali", "Tamil"], "Andhra Pradesh": ["Telugu"], "Arunachal Pradesh": ["English", "Hindi"],
  "Assam": ["Assamese", "Bengali"], "Bihar": ["Hindi", "Maithili", "Bhojpuri"], "Chandigarh": ["Hindi", "Punjabi"], "Chhattisgarh": ["Hindi"],
  "Dadra and Nagar Haveli and Daman and Diu": ["Gujarati", "Hindi"], "Delhi": ["Hindi"], "Goa": ["Konkani", "Marathi"], "Gujarat": ["Gujarati"],
  "Haryana": ["Hindi"], "Himachal Pradesh": ["Hindi"], "Jammu and Kashmir": ["Kashmiri", "Dogri", "Urdu", "Hindi"], "Jharkhand": ["Hindi", "Santali"],
  "Karnataka": ["Kannada"], "Kerala": ["Malayalam"], "Ladakh": ["Hindi"], "Lakshadweep": ["Malayalam"], "Madhya Pradesh": ["Hindi"],
  "Maharashtra": ["Marathi", "Hindi"], "Manipur": ["Manipuri", "English"], "Meghalaya": ["Khasi", "English"], "Mizoram": ["English"],
  "Nagaland": ["English"], "Odisha": ["Odia"], "Puducherry": ["Tamil"], "Punjab": ["Punjabi"], "Rajasthan": ["Hindi", "Rajasthani"],
  "Sikkim": ["Nepali"], "Tamil Nadu": ["Tamil"], "Telangana": ["Telugu", "Urdu"], "Tripura": ["Bengali"], "Uttar Pradesh": ["Hindi"],
  "Uttarakhand": ["Hindi"], "West Bengal": ["Bengali"],
};
const STATE_ALIAS = { orissa: "Odisha", pondicherry: "Puducherry", tn: "Tamil Nadu", ap: "Andhra Pradesh", up: "Uttar Pradesh", mp: "Madhya Pradesh", wb: "West Bengal", jk: "Jammu and Kashmir", newdelhi: "Delhi", nctofdelhi: "Delhi", uttaranchal: "Uttarakhand" };
const stateKey = v => String(v || "").toLowerCase().replace(/[^a-z]/g, "");
/** The state as written in IN_STATES ("tamilnadu", "Tamil nadu", "TN" → "Tamil Nadu"), or "" if not recognised. */
const canonState = v => { const k = stateKey(v); return k ? IN_STATES.find(x => stateKey(x) === k) || STATE_ALIAS[k] || "" : ""; };
const profileOf = u => S.settings.profiles?.[u] || {};
const statesOf = u => profileOf(u).states || [];
const profileLine = u => { const p = profileOf(u); const t = [(p.languages || []).join(", "), statesOf(u).join(", ")].filter(Boolean).join(" · "); return t ? `<span class="uMeta">${esc(t)}</span>` : ""; };

// ---------- searchable pickers: one value (state) or several (languages)
// <input type=hidden id=…> holds the value ("a|b|c" for several); comboVals(id) reads it.
function comboHTML(id, options, value, { multi = false, placeholder = "Choose…", label = "" } = {}) {
  const vals = multi ? (value || []) : (value ? [value] : []);
  return `<div class="combo${multi ? " multi" : ""}" data-ph="${esc(placeholder)}"><input type="hidden" id="${id}" value="${esc(vals.join("|"))}" data-opts="${esc(options.join("|"))}"><button type="button" class="comboBtn" data-act="combo" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(label || placeholder)}">${comboFace(vals, placeholder, multi)}</button></div>`;
}
function comboFace(vals, ph, multi) {
  const body = !vals.length ? `<span class="ph">${esc(ph)}</span>` : multi ? `<span class="chips">${vals.map(v => `<span class="chip">${esc(v)}</span>`).join("")}</span>` : `<span class="v">${esc(vals[0])}</span>`;
  return body + `<span class="cv">${ic("chevDown")}</span>`;
}
const comboVals = id => ($("#" + id)?.value || "").split("|").filter(Boolean);
let comboDone = null;
function openCombo(btn) {
  const wasOpen = btn.getAttribute("aria-expanded") === "true";
  comboDone?.(); if (wasOpen) return;
  const box = btn.closest(".combo"), hid = box.querySelector("input[type=hidden]");
  const multi = box.classList.contains("multi"), opts = hid.dataset.opts.split("|");
  let sel = new Set(hid.value.split("|").filter(Boolean)), act = 0, shown = opts;
  const p = document.createElement("div"); p.className = "comboPop";
  p.innerHTML = `<div class="comboS">${ic("search")}<input class="comboQ" type="text" placeholder="Search…" aria-label="Search" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="comboList"></div><ul role="listbox" id="comboList" ${multi ? 'aria-multiselectable="true"' : ""}></ul>${multi ? `<div class="comboFoot"><span></span><button type="button" class="btn sm" data-c="clear">Clear</button><button type="button" class="btn sm pri" data-c="done">Done</button></div>` : ""}`;
  document.body.appendChild(p);
  const q = p.querySelector(".comboQ"), ul = p.querySelector("ul");
  const place = () => {
    const r = btn.getBoundingClientRect(), w = Math.max(r.width, 260);
    p.style.width = w + "px"; p.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
    const below = innerHeight - r.bottom;
    if (below < 320 && r.top > below) { p.style.top = ""; p.style.bottom = (innerHeight - r.top + 6) + "px"; } else { p.style.bottom = ""; p.style.top = (r.bottom + 6) + "px"; }
  };
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    shown = opts.filter(o => o.toLowerCase().includes(t));
    if (t) shown = [...shown.filter(o => o.toLowerCase().startsWith(t)), ...shown.filter(o => !o.toLowerCase().startsWith(t))];
    act = Math.min(act, Math.max(0, shown.length - 1));
    ul.innerHTML = shown.length ? shown.map((o, i) => `<li role="option" id="cbo${i}" data-i="${i}" aria-selected="${sel.has(o)}" class="${i === act ? "act" : ""}${sel.has(o) ? " on" : ""}"><span class="tick">${sel.has(o) ? ic("check") : ""}</span>${esc(o)}</li>`).join("") : `<li class="none">No match for “${esc(q.value.trim())}”</li>`;
    q.setAttribute("aria-activedescendant", shown.length ? "cbo" + act : "");
    if (multi) p.querySelector(".comboFoot span").textContent = sel.size ? `${sel.size} selected` : "None selected";
    ul.querySelector(".act")?.scrollIntoView({ block: "nearest" });
  };
  const commit = () => { const v = multi ? opts.filter(o => sel.has(o)) : [...sel]; hid.value = v.join("|"); btn.innerHTML = comboFace(v, box.dataset.ph, multi); hid.dispatchEvent(new Event("change", { bubbles: true })); };
  const done = () => { p.remove(); btn.setAttribute("aria-expanded", "false"); document.removeEventListener("mousedown", off, true); removeEventListener("resize", done); document.removeEventListener("scroll", onScroll, true); comboDone = null; };
  const pick = i => { const o = shown[i]; if (o == null) return; if (multi) { sel.has(o) ? sel.delete(o) : sel.add(o); act = i; commit(); draw(); } else { sel = new Set([o]); commit(); done(); btn.focus(); } };
  const off = e => { if (!p.contains(e.target) && !btn.contains(e.target)) done(); };
  const onScroll = e => { if (!p.contains(e.target)) place(); };
  ul.addEventListener("mousedown", e => e.preventDefault()); // keep the focus in the search box
  ul.addEventListener("click", e => { const li = e.target.closest("li[data-i]"); if (li) pick(+li.dataset.i); });
  ul.addEventListener("mousemove", e => { const li = e.target.closest("li[data-i]"); if (li && +li.dataset.i !== act) { act = +li.dataset.i; ul.querySelector(".act")?.classList.remove("act"); li.classList.add("act"); q.setAttribute("aria-activedescendant", li.id); } });
  q.addEventListener("input", () => { act = 0; draw(); });
  q.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { e.preventDefault(); act = Math.min(act + 1, shown.length - 1); draw(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); act = Math.max(act - 1, 0); draw(); }
    else if (e.key === "Enter") { e.preventDefault(); pick(act); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); btn.focus(); }
    else if (e.key === "Tab") done();
  });
  p.querySelector(".comboFoot")?.addEventListener("click", e => { const b = e.target.closest("[data-c]"); if (!b) return; if (b.dataset.c === "clear") { sel.clear(); commit(); draw(); q.focus(); } else { done(); btn.focus(); } });
  btn.setAttribute("aria-expanded", "true"); comboDone = done;
  document.addEventListener("mousedown", off, true); addEventListener("resize", done); document.addEventListener("scroll", onScroll, true);
  place(); draw(); q.focus();
}
const langPicker = (id, picked = []) => comboHTML(id, LANGUAGES, picked, { multi: true, placeholder: "Languages spoken…", label: "Languages spoken" });
const statePicker = (id, picked = []) => comboHTML(id, IN_STATES, picked, { multi: true, placeholder: "States covered…", label: "States covered" });

// ---------- Leads → Auto-assign: share today's new leads out by state and language
/**
 * Plans who gets each of today's new leads that has no owner yet:
 *  1. the Sales Reps who cover the lead's state (Settings → Users & roles → states covered);
 *  2. if nobody covers it, the reps who speak the state's language (the first in STATE_LANGS
 *     that anyone on the team speaks);
 *  3. otherwise (no recognised state, or no match) all Sales Reps.
 * Within the group, the rep with the fewest leads today gets the next one.
 */
function autoAssignPlan() {
  const today = todayStr();
  const newToday = S.data.leads.filter(r => String(r.createdAt || "").slice(0, 10) === today);
  const todo = newToday.filter(r => !r.owner);
  const reps = (S.settings.users || []).filter(u => roleOf(u) === "Sales Rep" && isUserActive(u));
  const load = new Map(reps.map(u => [u, newToday.filter(r => r.owner === u).length]));
  const before = new Map(load);
  const speaks = (u, l) => (profileOf(u).languages || []).includes(l);
  const groups = new Map(); // state ("" = none / not recognised) → leads
  for (const r of todo) { const st = canonState(r.state); if (!groups.has(st)) groups.set(st, []); groups.get(st).push(r); }
  const rows = [];
  for (const [state, leads] of groups) {
    const cover = state ? reps.filter(u => statesOf(u).includes(state)) : [];
    const lang = state && !cover.length ? (STATE_LANGS[state] || []).find(l => reps.some(u => speaks(u, l))) || "" : "";
    const pool = cover.length ? cover : lang ? reps.filter(u => speaks(u, lang)) : [];
    rows.push({ state, leads, by: cover.length ? "state" : lang ? "lang" : "", lang, pool, raw: [...new Set(leads.map(r => String(r.state || "").trim()).filter(Boolean))], split: new Map() });
  }
  // the states with the fewest matching reps first, so a rep who covers many isn't used up early
  const matched = rows.filter(x => x.pool.length).sort((a, b) => a.pool.length - b.pool.length || b.leads.length - a.leads.length);
  const unmatched = rows.filter(x => !x.pool.length);
  const pickFrom = pool => [...pool].sort((a, b) => load.get(a) - load.get(b) || a.localeCompare(b))[0];
  const moves = [];
  for (const x of [...matched, ...unmatched]) {
    const pool = x.pool.length ? x.pool : reps;
    for (const r of x.leads) {
      if (!pool.length) continue;
      const u = pickFrom(pool);
      load.set(u, load.get(u) + 1); x.split.set(u, (x.split.get(u) || 0) + 1); moves.push([r, u]);
    }
  }
  return { newToday, todo, reps, before, load, matched, unmatched, moves };
}
function autoAssignLeads() {
  const P = autoAssignPlan();
  const splitTxt = x => [...x.split].sort((a, b) => b[1] - a[1]).map(([u, n]) => `<span class="aaChip">${esc(u)} <b>${n}</b></span>`).join("");
  const stateRows = [...P.matched].sort((a, b) => b.leads.length - a.leads.length).map(x => `<tr><td><b>${esc(x.state)}</b></td><td class="num">${x.leads.length}</td><td>${x.by === "state" ? `<span class="pill blue">Covers state</span>` : `<span class="pill">Speaks ${esc(x.lang)}</span><div class="muted" style="font-size:12px">nobody covers ${esc(x.state)}</div>`}</td><td>${x.pool.map(esc).join(", ")}</td><td>${splitTxt(x)}</td></tr>`).join("");
  const unRows = P.unmatched.map(x => `<tr class="aaWarn"><td><b>${x.state ? esc(x.state) : "No state"}</b>${!x.state && x.raw.length ? `<div class="muted" style="font-size:12px">Not recognised: ${x.raw.slice(0, 4).map(esc).join(", ")}${x.raw.length > 4 ? "…" : ""}</div>` : ""}</td><td class="num">${x.leads.length}</td><td>${x.state ? `Nobody covers it or speaks ${esc((STATE_LANGS[x.state] || []).join(" / ") || "its language")}` : "—"}</td><td class="muted">Shared across all reps</td><td>${splitTxt(x)}</td></tr>`).join("");
  const repRows = P.reps.map(u => { const p = profileOf(u); const add = P.load.get(u) - P.before.get(u); return `<tr><td><b>${esc(u)}</b><div class="muted" style="font-size:12px">${esc([(p.languages || []).join(", ") || "No languages set", (p.states || []).join(", ") || "no states set"].join(" · "))}</div></td><td class="num">${P.before.get(u)}</td><td class="num">${add ? `+${add}` : "—"}</td><td class="num"><b>${P.load.get(u)}</b></td></tr>`; }).join("");
  const n = P.moves.length;
  const tile = (label, v, cls = "") => `<div class="aaTile ${cls}"><span>${label}</span><b>${v}</b></div>`;
  const body = !P.newToday.length ? `<div class="empty"><b>No new leads today yet</b>Run this after today's leads come in from the Google Sheet.</div>`
    : !P.reps.length ? `<div class="empty"><b>No active Sales Reps to assign to</b>Add or set Sales Reps to Active in Settings → Users &amp; roles.</div>`
    : !P.todo.length ? `<div class="empty"><b>All ${P.newToday.length} of today's leads already have an owner</b>Nothing to assign.</div>`
    : `<h4 class="aaH">By state</h4><div class="tblWrap"><table class="items aaT"><thead><tr><th>State</th><th class="num">Leads</th><th>Matched by</th><th>Matching reps</th><th>Will go to</th></tr></thead><tbody>${stateRows}${unRows}</tbody></table></div>
       <h4 class="aaH">By rep (today)</h4><div class="tblWrap"><table class="items aaT"><thead><tr><th>Sales Rep</th><th class="num">Had</th><th class="num">New</th><th class="num">Total</th></tr></thead><tbody>${repRows}</tbody></table></div>
       ${P.reps.some(u => !(profileOf(u).languages || []).length && !statesOf(u).length) ? `<p class="hint">Reps without states or languages only get leads that match nobody. Set them in Settings → Users & roles (✎).</p>` : ""}`;
  openModal(`<div class="mh"><h2>Auto-assign today's leads</h2><button class="iconBtn" data-act="closeModal" aria-label="Close">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="aaTiles">${tile("New leads today", P.newToday.length)}${tile("Already assigned", P.newToday.length - P.todo.length)}${tile("To assign", P.todo.length, "pri")}${tile("Sales Reps", P.reps.length)}</div>${body}</div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button>${n ? `<button class="btn pri" id="aaGo">${ic("check")}Assign ${n} lead${n === 1 ? "" : "s"}</button>` : ""}</div>`);
  if (!n) return;
  $("#aaGo").onclick = () => {
    if (!guard()) return;
    const fresh = autoAssignPlan(); // someone may have assigned some meanwhile
    if (isMarketing()) { // Marketing can't edit leads: the database assigns them (unowned leads only, Sales Reps only)
      const moves = fresh.moves.filter(([r]) => !byId("leads", r.id)?.owner).map(([r, u]) => ({ id: r.id, owner: u }));
      if (!window.HEX_ASSIGN_LEADS) { toast("Auto-assign isn't available here", true); return; }
      $("#aaGo").disabled = true;
      window.HEX_ASSIGN_LEADS(moves).then(n => { closeModal(); toast(`Assigned ${n} lead${n === 1 ? "" : "s"} to ${new Set(moves.map(x => x.owner)).size} reps`); }, e => { $("#aaGo") && ($("#aaGo").disabled = false); toast(e.message || "Couldn't assign the leads", true); });
      return;
    }
    let done = 0;
    for (const [r, u] of fresh.moves) {
      const cur = byId("leads", r.id); if (!cur || cur.owner) continue;
      saveRecord("leads", { ...clone(cur), owner: u }, false); done++;
      // follow-up tasks a workflow made for the lead go with it
      for (const t of S.data.tasks.filter(t => t.relatedModule === "leads" && t.relatedId === r.id && !t.owner)) saveRecord("tasks", { ...clone(t), owner: u }, false);
    }
    closeModal(); toast(`Assigned ${done} lead${done === 1 ? "" : "s"} to ${new Set(fresh.moves.map(m => m[1])).size} reps`); scheduleRender();
  };
}

function editProfile(u) {
  const p = profileOf(u);
  openModal(`<div class="mh"><h2>${esc(u)}</h2><button class="iconBtn" data-act="closeModal" aria-label="Close">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="fi w"><label>Languages spoken</label>${langPicker("pfLangs", p.languages || [])}</div>
      <div class="fi w" style="margin-top:12px"><label>States covered</label>${statePicker("pfStates", statesOf(u))}</div></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="pfSave">Save</button></div>`, "sm");
  $("#pfSave").onclick = async () => {
    const profile = { languages: comboVals("pfLangs"), states: comboVals("pfStates") };
    $("#pfSave").disabled = true;
    try { await window.HEX_SETPROFILE(u, profile); closeModal(); toast(`Saved ${u}'s languages and states`); }
    catch (e) { toast(`Couldn't save: ${e.message || e}`, true); $("#pfSave").disabled = false; }
  };
}
function setCompany() {
  const st = S.settings; const dis = isAdmin() ? "" : "disabled";
  const inp = (k, l, ph = "", w = "") => `<div class="fi ${w}"><label>${l}</label><input data-sk="${k}" value="${esc(st[k] || "")}" placeholder="${esc(ph)}" ${dis}></div>`;
  return `<div class="grid2"><div class="card"><div class="cardH"><h3>Company profile</h3></div><div class="cardB"><div class="fg">
      ${inp("company", "Display name (shown in the app)")}${inp("legalName", "Legal name (on invoices)", "e.g. Hexaennea Technologies Pvt Ltd")}
      <div class="fi w"><label>Logo (PNG or JPG, used on PDFs)</label><div style="display:flex;align-items:center;gap:12px"><img src="${esc(brandLogoSrc())}" alt="Logo" style="max-height:48px;max-width:220px;border:1px solid var(--line);border-radius:6px;padding:4px;background:#fff">${st.logo ? "" : `<span class="muted" style="font-size:12px">HEXAENNEA logo (default)</span>`}
        ${isAdmin() ? `<label class="btn sm">${ic("upload")}${st.logo ? "Replace" : "Upload"}<input type="file" hidden accept="image/png,image/jpeg,image/webp" data-change="logoUpload"></label>${st.logo ? `<button class="btn sm ghost" data-act="logoRemove">Remove</button>` : ""}` : ""}</div></div>
      <div class="fi w"><label>Authorised signature (PNG with a clear or white background, shown on invoices)</label><div style="display:flex;align-items:center;gap:12px">${st.signature ? `<img src="${esc(st.signature)}" alt="Signature" style="max-height:48px;max-width:220px;border:1px solid var(--line);border-radius:6px;padding:4px;background:#fff">` : `<span class="muted" style="font-size:12px">No signature yet — invoices show a blank space to sign</span>`}
        ${isAdmin() ? `<label class="btn sm">${ic("upload")}${st.signature ? "Replace" : "Upload"}<input type="file" hidden accept="image/png,image/jpeg,image/webp" data-change="signatureUpload"></label>${st.signature ? `<button class="btn sm ghost" data-act="signatureRemove">Remove</button>` : ""}` : ""}</div></div>
      ${inp("street", "Address", "", "w")}${inp("city", "City")}
      <div class="fi"><label>State (decides CGST/SGST vs IGST)</label><select data-sk="state" ${dis}><option value=""></option>${IN_STATES.map(x => `<option ${x === st.state ? "selected" : ""}>${x}</option>`).join("")}</select></div>
      ${inp("zip", "PIN code")}${inp("country", "Country", "India")}${inp("phone", "Phone")}${inp("email", "Email")}${inp("website", "Website")}
      ${inp("gstin", "GSTIN", "15-character GST number")}${inp("pan", "PAN")}
      <div class="fi"><label>Currency</label><select data-sk="currency" ${dis}>${Object.keys(CUR_LOCALE).map(c => `<option ${c === st.currency ? "selected" : ""}>${c}</option>`).join("")}</select></div></div></div></div>
    <div class="card"><div class="cardH"><h3>Payments & invoice text</h3></div><div class="cardB"><div class="fg">
      ${inp("bankName", "Bank name")}${inp("accountName", "Account holder name")}${inp("accountNo", "Account number")}${inp("ifsc", "IFSC")}${inp("branch", "Branch")}${inp("upiId", "UPI ID (for the QR code)", "yourname@okhdfcbank")}
      <div class="fi w"><label>Default terms & conditions</label><textarea data-sk="invoiceTerms" ${dis}>${esc(st.invoiceTerms || "")}</textarea></div>
      ${inp("invoiceFooter", "Footer note on PDFs", "This is a computer-generated document.", "w")}
      ${inp("webFormEndpoint", "Web form endpoint (optional: leave blank to use this site)", "https://your-crm.vercel.app/api/web-form", "w")}
    </div>${isAdmin() ? `<div style="display:flex;justify-content:flex-end;margin-top:14px;gap:8px"><button class="btn" data-act="sampleInvoice">${ic("eye")}Preview an invoice</button><button class="btn pri" data-act="saveCompany">Save settings</button></div>` : ""}</div></div></div>`;
}
const permExpSet = () => S.permExpanded || (S.permExpanded = new Set());
const permRoleVal = () => (["Admin", ...PERM_ROLES].includes(S.permRole) ? S.permRole : "Admin");
const permSource = () => (S.permDirty && S.permDraft ? S.permDraft : S.settings);
function ensurePermDraft() {
  if (S.permDirty && S.permDraft) return S.permDraft;
  const ra = {};
  for (const r of PERM_ROLES) {
    ra[r] = {};
    for (const t of ACCESS_TREE) for (const s of t.subs) ra[r][s.k] = { ...permCrud(r, s.k, S.settings) };
  }
  S.permDraft = { roleAccess: ra, rolePerms: clone(S.settings.rolePerms || {}) };
  return S.permDraft;
}
function renderPermMatrix() {
  // Only an Admin can grant or remove permissions via checking/unchecking the UI checkboxes.
  if (!isAdmin()) return "";
  const selRole = permRoleVal();
  const isAdmSel = selRole === "Admin";
  const exp = permExpSet();
  const src = permSource();
  const allExpanded = ACCESS_TREE.every(t => exp.has(t.k));
  const dirty = !!S.permDirty;
  const cell = (k, op, on, indet, dis, label) =>
    `<td class="pmCell"><input type="checkbox" class="permChk" data-change="permDraft" data-r="${esc(selRole)}" data-k="${esc(k)}" data-op="${op}" ${on ? "checked" : ""} ${indet ? 'data-indet="1"' : ""} ${dis ? "disabled" : ""} aria-label="${esc(selRole)} ${esc(op)} access for ${esc(label)}"></td>`;
  const rows = ACCESS_TREE.map(t => {
    const isExp = exp.has(t.k);
    const parentCells = isAdmSel
      ? PERM_OPS.map(([op]) => cell(t.k, op, true, false, true, t.l)).join("")
      : (() => {
          const subPerms = t.subs.map(s => permCrud(selRole, s.k, src));
          return PERM_OPS.map(([op]) => {
            const all = subPerms.every(p => p[op]);
            const some = subPerms.some(p => p[op]);
            return cell(t.k, op, all, some && !all, t.subs.every(s => lockedOps(selRole, s.k).includes(op)), t.l);
          }).join("");
        })();
    const childRows = isExp ? t.subs.map(s => {
      const cells = isAdmSel
        ? PERM_OPS.map(([op]) => cell(s.k, op, true, false, true, s.l)).join("")
        : (() => {
            const p = permCrud(selRole, s.k, src);
            return PERM_OPS.map(([op]) => cell(s.k, op, p[op], false, lockedOps(selRole, s.k).includes(op), s.l)).join("");
          })();
      return `<tr class="permSub" data-parent="${esc(t.k)}"><td class="pmName"><span class="pmSubLbl">${esc(s.l)}</span></td>${cells}</tr>`;
    }).join("") : "";
    return `<tr class="permParent" data-tab="${esc(t.k)}"><td class="pmName"><button type="button" class="permExp" data-act="permToggle" data-k="${esc(t.k)}" aria-expanded="${isExp}" aria-label="${isExp ? "Collapse" : "Expand"} ${esc(t.l)}">${isExp ? "▾" : "▸"}</button><b>${esc(t.l)}</b><span class="pmCnt">${t.subs.length}</span></td>${parentCells}</tr>${childRows}`;
  }).join("");
  return `<div class="card"><div class="cardH"><h3>User &amp; Role Access Management</h3>${dirty ? `<span class="pill amber">Unsaved changes</span>` : ""}<span class="sp"></span>
      <label class="pmRoleLbl"><span>Role</span><select class="viewSel" data-change="permRole" aria-label="Select role">${["Admin", ...PERM_ROLES].map(r => `<option value="${esc(r)}" ${r === selRole ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
      <button type="button" class="btn sm" data-act="permExpandAll">${allExpanded ? "Collapse all" : "Expand all"}</button>
      <button type="button" class="btn sm" data-act="permCancel" ${dirty ? "" : "disabled"}>Cancel</button>
      <button type="button" class="btn sm pri" data-act="permSave" ${dirty ? "" : "disabled"}>Save Changes</button></div>
    <div class="cardB"><div class="tblWrap"><table class="items permTbl permMatrix">
      <thead>
        <tr><th rowspan="2" class="pmNameH">Tab / Submodule</th><th colspan="4" class="grpH">${esc(selRole.toUpperCase())}</th></tr>
        <tr>${PERM_OPS.map(([, l]) => `<th class="pmOp">${esc(l)}</th>`).join("")}</tr>
      </thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="permBar">
      <p class="hint" style="margin:0;flex:1">${isAdmSel ? "Admin always has full View, Create, Edit, and Delete access. Select Manager or Sales Rep from the Role dropdown to check or uncheck permissions." : `Only an Admin can grant or remove permissions for <b>${esc(selRole)}</b> by checking and unchecking the boxes above. Greyed-out boxes are changes this role can never make. Unchecking View on all submodules hides the parent tab automatically.`}</p>
      <button type="button" class="btn" data-act="permCancel" ${dirty ? "" : "disabled"}>Cancel</button>
      <button type="button" class="btn pri" data-act="permSave" ${dirty ? "" : "disabled"}>Save Changes</button>
    </div></div></div>`;
}
function setUsers() {
  const st = S.settings;
  return `<div class="usersStack"><div class="card"><div class="cardH"><h3>Users & roles</h3><span class="pill">${(st.users || []).length}</span></div><div class="cardB users">
    ${(st.users || []).map(u => `<div class="u">${avatar(u)}<span class="sp">${esc(u)}${u === S.me ? ' <span class="pill blue">You</span>' : ""}${profileLine(u)}</span>
      ${isAdmin() && window.HEX_SETPROFILE ? `<button class="iconBtn" data-act="editProfile" data-v="${esc(u)}" aria-label="Languages and states" title="Languages and states">${ic("edit")}</button>` : ""}
      <select data-change="setRole" data-u="${esc(u)}" ${isAdmin() && u !== S.me ? "" : "disabled"} aria-label="Role">${ROLES.map(r => `<option ${r === roleOf(u) ? "selected" : ""}>${r}</option>`).join("")}</select>
      <select class="uStatus${isUserActive(u) ? "" : " off"}" data-change="setUserStatus" data-u="${esc(u)}" ${isAdmin() ? "" : "disabled"} aria-label="Auto-assign status"><option value="Active" ${isUserActive(u) ? "selected" : ""}>Active</option><option value="Inactive" ${!isUserActive(u) ? "selected" : ""}>Inactive</option></select>
      <span class="muted" style="font-size:12px;width:80px;text-align:right">${MOD_KEYS.reduce((s, m) => s + S.data[m].filter(r => r.owner === u).length, 0)} records</span>
      ${isAdmin() && window.HEX_RESETPW && u !== S.me ? `<button class="iconBtn" data-act="resetPw" data-v="${esc(u)}" aria-label="Reset password" title="Reset password">${ic("lock")}</button>` : ""}${isAdmin() && (st.users || []).length > 1 && u !== S.me ? `<button class="iconBtn" data-act="delUser" data-v="${esc(u)}" aria-label="Remove user">${ic("trash")}</button>` : ""}</div>`).join("")}
    ${isAdmin() && window.HEX_INVITE ? `<div class="noteBox" style="margin-top:10px;flex-wrap:wrap"><input id="newUser" class="q" style="flex:1;min-width:160px;height:34px;border:1px solid var(--line);border-radius:7px;padding:0 10px" placeholder="Full name"><input id="newEmail" type="email" class="q" style="flex:1;min-width:180px;height:34px;border:1px solid var(--line);border-radius:7px;padding:0 10px" placeholder="Work email"><select id="newRole" style="border:1px solid var(--line);border-radius:7px">${ROLES.map(r => `<option ${r === "Sales Rep" ? "selected" : ""}>${r}</option>`).join("")}</select><div class="newProfile">${langPicker("newLangs")}${statePicker("newStates")}<button class="btn pri" data-act="inviteUser">${ic("send")}Invite</button></div></div><p class="hint">Languages and the states they cover are needed for every new user. You get a temporary password to give them; they choose their own when they first sign in.</p>` : ""}
    ${isAdmin() && !window.HEX_INVITE ? `<div class="noteBox" style="margin-top:10px"><input id="newUser" class="q" style="flex:1;height:34px;border:1px solid var(--line);border-radius:7px;padding:0 10px" placeholder="Full name of a teammate"><select id="newRole" style="border:1px solid var(--line);border-radius:7px">${ROLES.map(r => `<option ${r === "Sales Rep" ? "selected" : ""}>${r}</option>`).join("")}</select><button class="btn" data-act="addUser">${ic("plus")}Add</button></div>` : ""}</div></div>
    ${renderPermMatrix()}</div>`;
}
function setPipelines() {
  const canCr = isManagerUp() && canCreateSub("settings.pipelines");
  const canEd = isManagerUp() && canEditSub("settings.pipelines");
  const canDl = canDeleteSub("settings.pipelines");
  return `<div class="ph"><div class="muted">Run different sales processes side by side — e.g. direct sales and partner/channel deals — each with its own stages.</div><span class="sp"></span>${canCr ? `<button class="btn pri" data-act="editPipe">${ic("plus")}New Pipeline</button>` : ""}</div>
    <div class="card">${pipelines().map(p => {
    const n = S.data.deals.filter(d => pipeIdOf(d) === p.id); const open = n.filter(isOpenDeal); return `<div class="wf">${ic("deals")}<div class="body"><div class="t">${esc(p.name)} ${p.id === pipelines()[0].id ? `<span class="pill">Default</span>` : ""}</div>
      <div class="pipeStages">${p.stages.map((x, i) => `<span class="pill" style="background:${STAGE_PALETTE[i % STAGE_PALETTE.length]}22;color:${STAGE_PALETTE[i % STAGE_PALETTE.length]}">${esc(x.name)} · ${Number(x.prob) || 0}%</span>`).join("<span class='muted'>›</span>")}<span class="muted">›</span>${pill("Closed Won")}${pill("Closed Lost")}</div>
      <div class="rule" style="margin-top:6px">${n.length} deals · ${open.length} open worth ${money(open.reduce((s, d) => s + (Number(d.amount) || 0), 0), 1)}</div></div>
      ${canEd ? `<button class="btn sm" data-act="editPipe" data-id="${esc(p.id)}">${ic("edit")}Edit</button>` : ""}${pipelines().length > 1 && canDl ? `<button class="iconBtn" data-act="delPipe" data-id="${esc(p.id)}" aria-label="Delete pipeline">${ic("trash")}</button>` : ""}</div>`;
  }).join("")}</div>`;
}
function pipeForm(pid) {
  if (!guard() || !needRole(isManagerUp)) return;
  if (pid ? !canEditSub("settings.pipelines") : !canCreateSub("settings.pipelines")) { toast("You don't have permission to modify pipelines.", true); return; }
  const ex = pid ? pipeById(pid) : null;
  const p = ex ? clone(ex) : { id: "", name: "Partner / Channel Sales", stages: [{ name: "Partner Registered", prob: 10 }, { name: "Joint Discovery", prob: 30 }, { name: "Solution Proposed", prob: 60 }, { name: "Commercials Agreed", prob: 85 }] };
  const draw = () => {
    $("#ppBody").innerHTML = `<div class="fi"><label>Pipeline name <span class="req">*</span></label><input id="ppName" value="${esc(p.name)}"></div><div class="fsec">Stages (in order) · win probability %</div>
      ${p.stages.map((x, i) => `<div class="act" style="grid-template-columns:28px 1fr 90px auto auto auto"><span class="muted" style="align-self:center">${i + 1}</span><input data-si="${i}" data-sf="name" value="${esc(x.name)}"><input type="number" min="0" max="100" data-si="${i}" data-sf="prob" value="${esc(x.prob)}"><button class="iconBtn" data-up="${i}" aria-label="Move up">▲</button><button class="iconBtn" data-dn="${i}" aria-label="Move down">▼</button><button class="iconBtn" data-sdel="${i}" aria-label="Remove stage">${ic("trash")}</button></div>`).join("")}
      <button class="btn sm" id="ppAdd">${ic("plus")}Add stage</button><p class="hint">Closed Won and Closed Lost are added automatically to every pipeline.</p>`;
    const sync = () => { p.name = $("#ppName").value; $$("[data-si]").forEach(el => { p.stages[+el.dataset.si][el.dataset.sf] = el.dataset.sf === "prob" ? Math.max(0, Math.min(100, Number(el.value) || 0)) : el.value; }); };
    $("#ppAdd").onclick = () => { sync(); p.stages.push({ name: "New stage", prob: 50 }); draw(); };
    $$("[data-sdel]").forEach(b => b.onclick = () => { sync(); if (p.stages.length <= 1) { toast("A pipeline needs at least one stage", true); return; } p.stages.splice(+b.dataset.sdel, 1); draw(); });
    $$("[data-up]").forEach(b => b.onclick = () => { sync(); const i = +b.dataset.up; if (i > 0) [p.stages[i - 1], p.stages[i]] = [p.stages[i], p.stages[i - 1]]; draw(); });
    $$("[data-dn]").forEach(b => b.onclick = () => { sync(); const i = +b.dataset.dn; if (i < p.stages.length - 1) [p.stages[i + 1], p.stages[i]] = [p.stages[i], p.stages[i + 1]]; draw(); });
    modalState.sync = sync;
  };
  openModal(`<div class="mh"><h2>${ex ? "Edit" : "New"} Pipeline</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div><div class="mb" id="ppBody" style="padding-top:14px"></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="ppSave">Save pipeline</button></div>`);
  draw();
  $("#ppSave").onclick = () => {
    modalState.sync(); p.name = p.name.trim(); p.stages = p.stages.map(x => ({ name: String(x.name).trim(), prob: Number(x.prob) || 0 })).filter(x => x.name);
    if (!p.name) { toast("Name the pipeline", true); return; }
    if (p.stages.some(x => /^closed/i.test(x.name))) { toast("Stage names can't start with “Closed” — those are added automatically", true); return; }
    if (new Set(p.stages.map(x => x.name)).size !== p.stages.length) { toast("Each stage needs a different name", true); return; }
    const list = clone(pipelines());
    if (ex) {
      const oldNames = ex.stages.map(x => x.name); list[list.findIndex(x => x.id === ex.id)] = p;
      // deals sitting in a removed stage move to the first stage
      S.settings.pipelines = list;
      S.data.deals.filter(d => pipeIdOf(d) === p.id && isOpenDeal(d) && !p.stages.some(x => x.name === d.stage)).forEach(d => saveRecord("deals", { ...clone(d), stage: p.stages[0].name }, false));
      void oldNames;
    } else { p.id = uid("pl"); list.push(p); S.settings.pipelines = list; }
    Store.saveSettings(); closeModal(); toast("Pipeline saved");
  };
}
function setFields() {
  const m = S.cfMod || "leads"; const cf = (S.settings.customFields || {})[m] || [];
  return `<div class="ph"><select class="viewSel" data-change="cfMod">${MOD_KEYS.map(k => `<option value="${k}" ${k === m ? "selected" : ""}>${MODULES[k].label}</option>`).join("")}</select><span class="sp"></span>${isAdmin() ? `<button class="btn pri" data-act="cfNew">${ic("plus")}Add field</button>` : ""}</div>
    <div class="grid2"><div class="card"><div class="cardH"><h3>Your fields on ${esc(MODULES[m].label)}</h3><span class="pill">${cf.length}</span></div><div class="cardB mini">
      ${cf.map((f, i) => `<div class="row"><span class="sp"><b>${esc(f.l)}</b><br><small class="muted">${esc(CF_TYPES[f.t] || f.t)}${f.t === "select" ? ": " + esc((f.o || []).join(", ")) : ""}${f.list ? " · shown in list view" : ""}</small></span>${isAdmin() ? `<button class="iconBtn" data-act="cfEdit" data-i="${i}" aria-label="Edit field">${ic("edit")}</button><button class="iconBtn" data-act="cfDel" data-i="${i}" aria-label="Delete field">${ic("trash")}</button>` : ""}</div>`).join("") || `<div class="muted">No custom fields yet. Add the details your team needs to track — e.g. “WhatsApp opt-in”, “Budget”, “Competitor”.</div>`}</div></div>
    <div class="card"><div class="cardH"><h3>Built-in fields</h3><span class="pill">${MODULES[m].baseFields.length}</span></div><div class="cardB" style="font-size:13px;color:var(--ink2);line-height:1.9">${MODULES[m].baseFields.map(f => esc(f.l)).join(" · ")}</div></div></div>
    <p class="hint">Custom fields appear in an “Additional Information” section on the record and its form, and work in filters, reports, imports, exports, workflow, scoring and assignment rules.</p>`;
}
function cfForm(m, i) {
  if (!guard() || !needRole(isAdmin)) return;
  const all = clone((S.settings.customFields || {})[m] || []); const ex = i != null ? all[i] : null;
  const f = ex ? clone(ex) : { l: "", t: "text", o: [], list: false };
  openModal(`<div class="mh"><h2>${ex ? "Edit" : "Add"} field · ${esc(MODULES[m].label)}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="fg"><div class="fi w"><label>Field label <span class="req">*</span></label><input id="cfL" value="${esc(f.l)}" placeholder="e.g. WhatsApp opt-in"></div>
      <div class="fi"><label>Type</label><select id="cfT" ${ex ? "disabled" : ""}>${Object.entries(CF_TYPES).map(([k, l]) => `<option value="${k}" ${k === f.t ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="fi" style="justify-content:flex-end"><label class="chk" style="font-weight:400"><input type="checkbox" id="cfList" ${f.list ? "checked" : ""}> Show as a column in the list view</label></div>
      <div class="fi w" id="cfOW" ${f.t === "select" ? "" : "hidden"}><label>Options (one per line)</label><textarea id="cfO">${esc((f.o || []).join("\n"))}</textarea></div></div></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="cfSave">Save field</button></div>`, "sm");
  $("#cfT").onchange = e => { $("#cfOW").hidden = e.target.value !== "select"; };
  $("#cfSave").onclick = () => {
    f.l = $("#cfL").value.trim(); f.t = $("#cfT").value; f.list = $("#cfList").checked; f.o = f.t === "select" ? $("#cfO").value.split("\n").map(x => x.trim()).filter(Boolean) : undefined;
    if (!f.l) { toast("Give the field a label", true); return; }
    if (f.t === "select" && !f.o.length) { toast("Add at least one option", true); return; }
    if (!f.k) { let k = "cf_" + f.l.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30); while (MODULES[m].fields.some(x => x.k === k)) k += "_2"; f.k = k; }
    if (ex) all[i] = f; else all.push(f);
    S.settings.customFields = { ...(S.settings.customFields || {}), [m]: all }; applyCustomFields(); Store.saveSettings(); closeModal(); toast("Field saved");
  };
}
function setData() {
  const total = MOD_KEYS.reduce((s, m) => s + S.data[m].length, 0);
  return `<div class="grid2"><div class="card"><div class="cardH"><h3>Backup & export</h3></div><div class="cardB">
    <p class="hint" style="margin-top:0">${total} records across ${MOD_KEYS.length} modules. ${S.mode === "db" ? "Data is saved to this page's database and shared with everyone you give edit access." : "Preview mode: nothing is saved."}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="backup">${ic("download")}Export full backup (JSON)</button><button class="btn" data-act="exportAll">${ic("download")}Export a module (Excel)</button></div>
    ${isAdmin() ? `<div class="fsec">Restore / move data</div><p class="hint" style="margin-top:0">Load a backup file exported from HEX CRM — for example to move your data to your own server. Records with the same ID are updated; nothing is deleted.</p><label class="btn">${ic("upload")}Restore from backup…<input type="file" hidden accept=".json,application/json" data-change="restoreBackup"></label>` : ""}</div></div>
    <div class="card"><div class="cardH"><h3>Modules</h3></div><div class="cardB mini">${MOD_KEYS.map(m => `<div class="row">${ic(MODULES[m].icon)}<span class="sp">${esc(MODULES[m].label)}</span><span class="muted">${MODULES[m].fields.length} fields · ${S.data[m].length} records</span></div>`).join("")}</div></div></div>${bulkCard()}${clearDataBox()}`;
}
function readLogo(file) {
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => { const scale = Math.min(1, 360 / img.width, 140 / img.height); const w = Math.round(img.width * scale), h = Math.round(img.height * scale); const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").drawImage(img, 0, 0, w, h); URL.revokeObjectURL(url); let d = c.toDataURL("image/png"); if (d.length > 140000) d = c.toDataURL("image/jpeg", 0.88); res(d); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("bad image")); }; img.src = url;
  });
}

// ---------- Forecasts & targets
function fcMonths() {
  const mode = S.fcMode || "quarter"; const base = S.fcKey || todayStr().slice(0, 7);
  const [y, mo] = base.split("-").map(Number);
  if (mode === "month") return [base];
  const q0 = Math.floor((mo - 1) / 3) * 3; return [0, 1, 2].map(i => `${y}-${pad(q0 + i + 1)}`);
}
function fcLabel(ms) { if (ms.length === 1) return `${MONTHS[+ms[0].slice(5) - 1]} ${ms[0].slice(0, 4)}`; const q = Math.floor((+ms[0].slice(5) - 1) / 3) + 1; return `Q${q} ${ms[0].slice(0, 4)} (${MONTHS[+ms[0].slice(5) - 1]}–${MONTHS[+ms[2].slice(5) - 1]})`; }
function renderForecasts() {
  const ms = fcMonths(); const inP = d => ms.includes(String(d.closingDate || "").slice(0, 7));
  const users = isManagerUp() ? (S.settings.users || []) : [S.me];
  const canSetTargets = isManagerUp() && (canCreateSub("forecasts.targets") || canEditSub("forecasts.targets"));
  const T = S.settings.targets || {};
  const rows = users.map(u => {
    const target = ms.reduce((s, mo) => s + (Number((T[mo] || {})[u]) || 0), 0);
    const ds = S.data.deals.filter(d => d.owner === u && inP(d));
    const won = ds.filter(d => d.stage === "Closed Won").reduce((s, d) => s + (Number(d.amount) || 0), 0);
    const open = ds.filter(isOpenDeal); const pipe = open.reduce((s, d) => s + (Number(d.amount) || 0), 0);
    const weighted = open.reduce((s, d) => s + (Number(d.amount) || 0) * (Number(d.probability) || 0) / 100, 0);
    const commit = open.filter(d => (Number(d.probability) || 0) >= 75).reduce((s, d) => s + (Number(d.amount) || 0), 0);
    return { u, target, won, pipe, weighted, commit, n: open.length };
  });
  const tot = rows.reduce((a, r) => { for (const k of ["target", "won", "pipe", "weighted", "commit", "n"]) a[k] += r[k]; return a; }, { target: 0, won: 0, pipe: 0, weighted: 0, commit: 0, n: 0 });
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const bar = r => { const max = Math.max(r.target, r.won + r.weighted, 1); return `<div class="fcBar" title="Won ${money(r.won)} · weighted pipeline ${money(r.weighted)} · target ${money(r.target)}"><span class="w" style="width:${(r.won / max * 100).toFixed(1)}%"></span><span class="p" style="width:${(r.weighted / max * 100).toFixed(1)}%"></span>${r.target ? `<i style="left:${(r.target / max * 100).toFixed(1)}%"></i>` : ""}</div>`; };
  const yrs = [Number(todayStr().slice(0, 4)) - 1, Number(todayStr().slice(0, 4)), Number(todayStr().slice(0, 4)) + 1];
  const periodOpts = (S.fcMode || "quarter") === "month" ? yrs.flatMap(y => MONTHS.map((mn, i) => [`${y}-${pad(i + 1)}`, `${mn} ${y}`])) : yrs.flatMap(y => [1, 2, 3, 4].map(q => [`${y}-${pad(q * 3 - 2)}`, `Q${q} ${y}`]));
  const cur = ms[0];
  return `<div class="ph"><div><h1>Forecasts</h1><div class="muted" style="margin-top:3px">Targets vs. what's won and what's likely to close — ${esc(fcLabel(ms))}</div></div><span class="sp"></span>
      <div class="seg"><button class="${(S.fcMode || "quarter") === "month" ? "on" : ""}" data-act="fcMode" data-v="month">Month</button><button class="${(S.fcMode || "quarter") === "quarter" ? "on" : ""}" data-act="fcMode" data-v="quarter">Quarter</button></div>
      <select class="viewSel" data-change="fcKey">${periodOpts.map(([k, l]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${l}</option>`).join("")}</select>
      ${canSetTargets ? `<button class="btn pri" data-act="setTargets">${ic("target")}Set targets</button>` : ""}</div>
    <div class="kpis">
      <div class="card kpi"><div class="l">Target</div><div class="v">${money(tot.target, 1)}</div><div class="s">${tot.target ? "" : "No targets set for this period"}</div></div>
      <div class="card kpi"><div class="l">Won</div><div class="v" style="color:var(--ok)">${money(tot.won, 1)}</div><div class="s">${pct(tot.won, tot.target)}% of target</div></div>
      <div class="card kpi"><div class="l">Forecast (won + weighted)</div><div class="v">${money(tot.won + tot.weighted, 1)}</div><div class="s">${pct(tot.won + tot.weighted, tot.target)}% of target · commit ${money(tot.commit, 1)}</div></div>
      <div class="card kpi"><div class="l">Gap to target</div><div class="v" style="color:${tot.target - tot.won > 0 ? "var(--bad)" : "var(--ok)"}">${money(Math.max(0, tot.target - tot.won), 1)}</div><div class="s">${tot.n} open deals closing in period · ${money(tot.pipe, 1)}</div></div></div>
    <div class="card"><div class="tblWrap"><table class="t"><thead><tr><th class="nos">Salesperson</th><th class="nos num">Target</th><th class="nos num">Won</th><th class="nos num">Achieved</th><th class="nos num">Commit (75%+)</th><th class="nos num">Weighted pipeline</th><th class="nos num">Forecast</th><th class="nos" style="width:28%">Progress</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${ownerChip(r.u)}</td><td class="num">${r.target ? money(r.target) : `<span class="muted">—</span>`}</td><td class="num"><b>${money(r.won)}</b></td><td class="num">${r.target ? `<span class="pill ${pct(r.won, r.target) >= 100 ? "green" : pct(r.won, r.target) >= 60 ? "amber" : "red"}">${pct(r.won, r.target)}%</span>` : "—"}</td><td class="num">${money(r.commit)}</td><td class="num">${money(r.weighted)}</td><td class="num">${money(r.won + r.weighted)}</td><td>${bar(r)}</td></tr>`).join("")}
      <tr><td><b>Total</b></td><td class="num"><b>${money(tot.target)}</b></td><td class="num"><b>${money(tot.won)}</b></td><td class="num"><b>${pct(tot.won, tot.target)}%</b></td><td class="num"><b>${money(tot.commit)}</b></td><td class="num"><b>${money(tot.weighted)}</b></td><td class="num"><b>${money(tot.won + tot.weighted)}</b></td><td>${bar(tot)}</td></tr></tbody></table></div></div>
    <p class="hint"><span class="lg w"></span> Won &nbsp; <span class="lg p"></span> Weighted pipeline (amount × probability) &nbsp; <span class="lg t"></span> Target. Deals count in the period of their closing date.</p>`;
}
function targetsForm() {
  if (!guard() || !needRole(isManagerUp)) return;
  if (!canCreateSub("forecasts.targets") && !canEditSub("forecasts.targets")) { toast("You don't have permission to edit sales targets.", true); return; }
  const ms = fcMonths(); const T = clone(S.settings.targets || {}); const users = S.settings.users || [];
  openModal(`<div class="mh"><h2>Sales targets · ${esc(fcLabel(ms))}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><table class="items"><thead><tr><th>Salesperson</th>${ms.map(mo => `<th class="r">${MONTHS[+mo.slice(5) - 1]} ${mo.slice(0, 4)}</th>`).join("")}</tr></thead><tbody>
    ${users.map(u => `<tr><td>${ownerChip(u)}</td>${ms.map(mo => `<td><input type="number" min="0" step="any" class="r" data-tu="${esc(u)}" data-tm="${mo}" value="${esc((T[mo] || {})[u] ?? "")}" placeholder="0"></td>`).join("")}</tr>`).join("")}</tbody></table>
    <p class="hint">Revenue each person should close (won deals) in each month, in ${esc(S.settings.currency || "INR")}.</p></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="tgSave">Save targets</button></div>`);
  $("#tgSave").onclick = () => { $$("[data-tu]").forEach(el => { const mo = el.dataset.tm; T[mo] = T[mo] || {}; const v = Number(el.value); if (v > 0) T[mo][el.dataset.tu] = v; else delete T[mo][el.dataset.tu]; }); S.settings.targets = T; Store.saveSettings(); closeModal(); toast("Targets saved"); };
}

// ---------- actions & change handlers for the new features
Object.assign(ACT, {
  sendMenu: el => sendMenu(el),
  docPreview: el => docPreview(el.dataset.m, el.dataset.id),
  docPdf: el => downloadDocPdf(el.dataset.m, el.dataset.id),
  recordPayment: el => recordPayment(el.dataset.id),
  delPayment: el => { const r = byId("invoices", el.dataset.id); if (!r || !guard()) return; if (!canDeleteSub("invoices.payments") || (!isManagerUp() && r.owner !== S.me)) { toast("You don't have permission to delete payments.", true); return; } const i = +el.dataset.i; const p = r.payments[i]; confirmBox("Delete payment?", `${esc(money(p.amount))} on ${esc(fmtDate(p.date))} will be removed and the balance updated.`, () => { const rec = clone(r); rec.payments.splice(i, 1); if (rec.status === "Paid" || rec.status === "Partially Paid") rec.status = rec.payments.length ? "Partially Paid" : "Sent"; rec.timeline = [...(rec.timeline || []), tlEntry(`Payment of ${money(p.amount)} deleted`)]; saveRecord("invoices", rec, false, { force: true, skipPerm: true }); }); },
  markPaid: el => { const r = byId("invoices", el.dataset.id); if (!r || !guard()) return; if (!canEdit("invoices", r) && !canEditSub("invoices.payments")) { toast("You don't have permission to update invoices.", true); return; } const bal = balanceOf(r); const rec = clone(r); if (bal > 0) rec.payments = [...(rec.payments || []), { amount: bal, date: todayStr(), mode: "Other", ref: "Marked as paid", by: S.me, at: nowStr() }]; rec.status = "Paid"; saveRecord("invoices", rec, false, { force: true, skipPerm: true }); toast("Invoice marked as paid"); },
  delAtt: el => { if (!guard() || !isAdmin()) { toast("Only an Admin can delete files.", true); return; } deleteAttachment(el.dataset.id); },
  tplTab: el => { S.tplTab = el.dataset.v; scheduleRender(); },
  tplNew: () => templateForm(),
  tplEdit: el => templateForm(byId("templates", el.dataset.id)),
  tplDel: el => { const t = byId("templates", el.dataset.id); if (!t || !guard()) return; if (!isAdmin() || !canDeleteSub("templates." + (t.channel || "whatsapp"))) { toast("You don't have permission to delete templates.", true); return; } confirmBox("Delete template?", `“${esc(t.name)}” will be removed for everyone.`, () => Store.del("templates", t.id)); },
  tplCopy: el => { const t = byId("templates", el.dataset.id); const rec = S.tplCtx ? byId(S.tplCtx.m, S.tplCtx.id) : null; const vals = rec ? mergeValues(S.tplCtx.m, rec) : null; const body = vals ? fillTemplate(t.body, vals) : t.body; const sub = t.subject ? (vals ? fillTemplate(t.subject, vals) : t.subject) : ""; copyText(t.channel === "email" && sub ? `Subject: ${sub}\n\n${body}` : body, t.channel === "whatsapp" ? "Copied — paste it into WhatsApp" : "Copied — paste it into your email"); },
  tplSeed: async () => { if (!guard() || !needRole(isAdmin, "Only an Admin can manage templates.") || !canCreateSub("templates." + (S.tplTab || "whatsapp"))) return; const have = new Set(S.data.templates.map(t => t.id)); for (const t of DEFAULT_TEMPLATES) if (!have.has(t.id)) await Store.put("templates", { ...t, createdAt: nowStr(), updatedAt: nowStr(), owner: S.me }); toast("Starter templates added"); },
  autoTab: el => { S.autoTab = el.dataset.v; scheduleRender(); },
  editAssign: el => assignForm(el.dataset.m),
  scoreMod: el => { S.scoreMod = el.dataset.v; scheduleRender(); },
  editScoring: el => scoringForm(el.dataset.m),
  wfNewForm: () => webFormForm(),
  wfEditForm: el => webFormForm(byId("webforms", el.dataset.id)),
  wfDelForm: el => { if (!guard() || !canDeleteSub("automation.webforms")) { toast("You don't have permission to delete web forms.", true); return; } const f = byId("webforms", el.dataset.id); confirmBox("Delete web form?", `“${esc(f.name)}” stops accepting submissions. Leads already captured stay.`, () => Store.del("webforms", f.id)); },
  wfTest: el => webFormTest(el.dataset.id),
  wfEmbed: el => webFormEmbed(el.dataset.id),
  setTab: el => { S.setTab = el.dataset.v; scheduleRender(); },
  saveCompany: () => { if (!guard() || !needRole(isAdmin)) return; $$("[data-sk]").forEach(el => { S.settings[el.dataset.sk] = el.value.trim(); }); Store.saveSettings(); toast("Settings saved"); },
  logoRemove: () => { if (!guard() || !needRole(isAdmin)) return; S.settings.logo = ""; Store.saveSettings(); },
  signatureRemove: () => { if (!guard() || !needRole(isAdmin)) return; S.settings.signature = ""; Store.saveSettings(); },
  sampleInvoice: () => { const inv = vis("invoices")[0]; if (!inv) { toast("Create an invoice first", true); return; } $$("[data-sk]").forEach(el => { S.settings[el.dataset.sk] = el.value.trim(); }); docPreview("invoices", inv.id); },
  addUser: () => { if (!guard() || !needRole(isAdmin)) return; const n = $("#newUser").value.trim(); if (!n) return; if ((S.settings.users || []).includes(n)) { toast("That user already exists", true); return; } S.settings.users = [...(S.settings.users || []), n]; S.settings.roles = { ...(S.settings.roles || {}), [n]: $("#newRole").value }; Store.saveSettings(); toast("User added"); },
  delUser: el => { if (!guard() || !needRole(isAdmin)) return; const u = el.dataset.v; if (u === S.me) { toast("You can't remove yourself.", true); return; } confirmBox(`Remove ${esc(u)}?`, "Their records keep their owner name; they just won't appear in owner lists or rotations.", async () => { if (window.HEX_DELUSER) { try { await window.HEX_DELUSER(u); } catch (e) { toast(`Couldn't remove ${u}: ${e.message || e}`, true); return; } } S.settings.users = S.settings.users.filter(x => x !== u); const r = { ...(S.settings.roles || {}) }; delete r[u]; S.settings.roles = r; const us = { ...(S.settings.userStatus || {}) }; delete us[u]; S.settings.userStatus = us; Store.saveSettings(); }, "Remove"); },
  editPipe: el => pipeForm(el.dataset.id),
  delPipe: el => { if (!guard() || !canDeleteSub("settings.pipelines")) { toast("You don't have permission to delete pipelines.", true); return; } const p = pipeById(el.dataset.id); const deals = S.data.deals.filter(d => pipeIdOf(d) === p.id); const dest = pipelines().find(x => x.id !== p.id); confirmBox(`Delete “${esc(p.name)}”?`, `${deals.length} deal(s) will move to “${esc(dest.name)}” (open deals go to its first stage).`, () => { S.settings.pipelines = pipelines().filter(x => x.id !== p.id); Store.saveSettings(); deals.forEach(d => saveRecord("deals", { ...clone(d), pipelineId: dest.id, stage: isOpenDeal(d) ? dest.stages[0].name : d.stage }, false, { skipPerm: true })); if (S.pipe === p.id) S.pipe = dest.id; }); },
  cfNew: () => cfForm(S.cfMod || "leads"),
  cfEdit: el => cfForm(S.cfMod || "leads", +el.dataset.i),
  cfDel: el => { if (!guard() || !needRole(isAdmin)) return; const m = S.cfMod || "leads"; const all = clone((S.settings.customFields || {})[m] || []); const f = all[+el.dataset.i]; confirmBox(`Delete field “${esc(f.l)}”?`, "The field disappears from forms and lists. Values already saved stay in the records and come back if you re-create a field with the same name.", () => { all.splice(+el.dataset.i, 1); S.settings.customFields = { ...(S.settings.customFields || {}), [m]: all }; applyCustomFields(); Store.saveSettings(); }); },
  fcMode: el => { S.fcMode = el.dataset.v; S.fcKey = null; scheduleRender(); },
  setTargets: () => targetsForm(),
  permToggle: el => { const exp = permExpSet(); const k = el.dataset.k; if (exp.has(k)) exp.delete(k); else exp.add(k); scheduleRender(); },
  permExpandAll: () => { const exp = permExpSet(); const all = ACCESS_TREE.every(t => exp.has(t.k)); exp.clear(); if (!all) ACCESS_TREE.forEach(t => exp.add(t.k)); scheduleRender(); },
  permCancel: () => { S.permDraft = null; S.permDirty = false; scheduleRender(); toast("Unsaved permission changes discarded"); },
  permSave: async () => {
    if (!guard() || !needRole(isAdmin, "Only an Admin can configure permissions.")) return;
    if (!S.permDirty || !S.permDraft) return;
    const ra = {};
    const rp = {};
    for (const r of PERM_ROLES) {
      ra[r] = {};
      rp[r] = {};
      for (const t of ACCESS_TREE) {
        for (const s of t.subs) {
          const p = permCrud(r, s.k, S.permDraft);
          ra[r][s.k] = { v: !!p.v, c: !!(p.v && p.c), e: !!(p.v && p.e), d: !!(p.v && p.d) };
        }
        const subVals = t.subs.map(s => ra[r][s.k]);
        rp[r][t.k] = subVals.some(x => x.v);
      }
    }
    S.settings.roleAccess = ra;
    S.settings.rolePerms = rp;
    await Store.saveSettings();
    S.permDraft = null;
    S.permDirty = false;
    scheduleRender();
    toast("Role permissions saved");
  },
});
ACT.assignInvalid = el => assignInvalid(el.dataset.id ? [el.dataset.id] : [...lvState("invalidleads").sel]);
// header button: the ticked leads, or else every unassigned lead in the current view and filters
ACT.openMovedLead = el => {
  const r = byId("invalidleads", el.dataset.id);
  if (r?.leadId && byId("leads", r.leadId)) openRecord("leads", r.leadId);
  else toast("That lead isn't on this page yet: find it under Leads", true);
};
ACT.bulkAssignInvalid = () => {
  const st = lvState("invalidleads");
  const ids = st.sel.size ? [...st.sel] : listRows("invalidleads").filter(r => !r.leadId && r.status !== "Assigned").map(r => r.id);
  if (!ids.length) { toast("No unassigned invalid leads in this view", true); return; }
  assignInvalid(ids);
};
// sales reps can't delete others' records
const _recMenu = ACT.recMenu;
ACT.recMenu = el => {
  const m = el.dataset.m, r = byId(m, el.dataset.id);
  if (noCreate(m) && r) { // no Clone: these records come only from the import
    showMenu(el, [...(canEdit(m, r) ? [{ label: "Edit", icon: "edit", fn: () => openForm(m, r) }] : []),
      ...(m === "invalidleads" && r.leadId ? [{ label: "Open in Leads", icon: "leads", fn: () => ACT.openMovedLead({ dataset: { id: r.id } }) }]
        : m === "invalidleads" && canAssignInvalid() ? [{ label: "Assign to user", icon: "contacts", fn: () => assignInvalid([r.id]) }] : []),
      ...(canDelete(m, r) ? ["-", { label: "Delete", icon: "trash", fn: () => confirmBox(`Delete this ${MODULES[m].one.toLowerCase()}?`, `“${esc(MODULES[m].title(r))}” will be permanently removed.`, () => { deleteRecord(m, r.id); S.detail = null; scheduleRender(); }) }] : [])]);
    return;
  }
  if (m === "invoices" && r) {
    const canUpd = canEdit("invoices", r) || canEditSub("invoices.payments");
    const items = canUpd ? [{ label: "Mark as paid", icon: "check", fn: () => ACT.markPaid({ dataset: { id: r.id } }) }, { label: "Cancel invoice", icon: "x", fn: () => confirmBox("Cancel invoice?", "The invoice stays on record with status Cancelled.", () => saveRecord("invoices", { ...clone(r), status: "Cancelled" }, false), "Cancel invoice") }] : [];
    if (items.length) { showMenu(el, [...items, "-", { label: "More…", icon: "more", fn: () => setTimeout(() => _recMenu(el), 0) }]); return; }
  }
  if (r && !canEdit(m, r) && !canDelete(m, r)) {
    if (canCreate(m) && !noCreate(m)) { showMenu(el, [{ label: "Clone", icon: "copy", fn: () => { const c = clone(r); delete c.id; delete c.number; delete c.timeline; c.owner = S.me; openForm(m, null, c); } }]); }
    else showMenu(el, [{ label: "No actions available", icon: "lock", fn: () => { } }]);
    return;
  }
  _recMenu(el);
};
const _massDelete = ACT.massDelete;
ACT.massDelete = el => { const m = el.dataset.m; if (!canDelete(m)) { toast("You don't have permission to delete records.", true); return; } _massDelete(el); };
Object.assign(CHANGE, {
  setPipe: el => { S.pipe = el.value; scheduleRender(); },
  attUpload: el => uploadAttachments(el),
  tplCtx: el => { const [m, id] = el.value.split(":"); S.tplCtx = el.value ? { m, id } : null; scheduleRender(); },
  setRole: async el => { if (!guard() || !needRole(isAdmin)) { scheduleRender(); return; } const u = el.dataset.u, role = el.value; if (u === S.me) { toast("You can't change your own role.", true); scheduleRender(); return; } if (window.HEX_SETROLE) { try { await window.HEX_SETROLE(u, role); } catch (e) { toast(`Couldn't change the role: ${e.message || e}`, true); scheduleRender(); return; } } S.settings.roles = { ...(S.settings.roles || {}), [u]: role }; Store.saveSettings(); toast(`${u} is now ${role}`); },
  permRole: el => {
    if (!isAdmin()) { scheduleRender(); return; }
    S.permRole = ["Admin", ...PERM_ROLES].includes(el.value) ? el.value : "Admin";
    scheduleRender();
  },
  permDraft: el => {
    // Only an Admin can grant or remove permissions via checking/unchecking the UI checkboxes.
    if (!guard() || !needRole(isAdmin, "Only an Admin can configure permissions.")) { scheduleRender(); return; }
    const r = el.dataset.r, k = el.dataset.k, op = el.dataset.op, on = !!el.checked;
    if (!PERM_ROLES.includes(r) || !["v", "c", "e", "d"].includes(op)) { scheduleRender(); return; }
    const draft = ensurePermDraft();
    const applySub = (subKey, val) => {
      const cur = draft.roleAccess[r][subKey] || permCrud(r, subKey, draft);
      const next = { ...cur, [op]: val };
      if (op === "v" && !val) { next.c = false; next.e = false; next.d = false; }
      if (op !== "v" && val) next.v = true;
      draft.roleAccess[r][subKey] = next;
    };
    const pNode = ACCESS_MAP[k];
    if (pNode?.subs?.length) pNode.subs.forEach(s => applySub(s.k, on));
    else applySub(k, on);
    S.permDirty = true;
    scheduleRender();
  },
  setUserStatus: el => { if (!guard() || !needRole(isAdmin)) { scheduleRender(); return; } const u = el.dataset.u, status = el.value === "Inactive" ? "Inactive" : "Active"; const next = { ...(S.settings.userStatus || {}) }; if (status === "Inactive") next[u] = "Inactive"; else delete next[u]; S.settings.userStatus = next; Store.saveSettings(); toast(`${u} is now ${status} for auto-assign`); },
  cfMod: el => { S.cfMod = el.value; scheduleRender(); },
  fcKey: el => { S.fcKey = el.value; scheduleRender(); },
  logoUpload: async el => { const f = el.files[0]; el.value = ""; if (!f || !guard() || !needRole(isAdmin)) return; try { S.settings.logo = await readLogo(f); Store.saveSettings(); toast("Logo updated"); } catch (e) { toast("That image couldn't be read", true); } },
  signatureUpload: async el => { const f = el.files[0]; el.value = ""; if (!f || !guard() || !needRole(isAdmin)) return; try { S.settings.signature = await readLogo(f); Store.saveSettings(); toast("Signature updated"); } catch (e) { toast("That image couldn't be read", true); } },
});
// check whether this viewer can upload files (editors only) once the page connects
async function checkAssets() { if (S.mode !== "db") return; const a = await getAssets(); S.assetsOk = !!a; scheduleRender(); }

// ---------- deployed-version helpers: sign out, invites, opening files, restoring a backup
Object.assign(ACT, {
  signOut: () => window.HEX_SIGNOUT && window.HEX_SIGNOUT(),
  changePw: () => window.HEX_CHANGEPW && window.HEX_CHANGEPW(),
  accountMenu: (el, e) => accountMenu(el, e),
  notifMenu: (el, e) => notifMenu(el, e),
  resetPw: el => window.HEX_RESETPW && window.HEX_RESETPW(el.dataset.v),
  editProfile: el => { if (needRole(isAdmin)) editProfile(el.dataset.v); },
  combo: el => openCombo(el),
  autoAssign: () => { if (guard() && needRole(canAutoAssign, "Only Admins, Managers and Marketing assign leads.")) autoAssignLeads(); },
  inviteUser: async el => {
    if (!guard() || !needRole(isAdmin)) return;
    const name = $("#newUser").value.trim(), email = $("#newEmail").value.trim(), role = $("#newRole").value;
    const profile = { languages: comboVals("newLangs"), states: comboVals("newStates") };
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast("Enter a full name and a valid email", true); return; }
    if (!profile.languages.length || !profile.states.length) { toast("Pick the languages they speak and the states they cover", true); return; }
    if ((S.settings.users || []).includes(name)) { toast("Someone with that name already exists", true); return; }
    el.disabled = true;
    try { await window.HEX_INVITE(email, name, role, profile); S.settings.users = [...(S.settings.users || []), name]; S.settings.roles = { ...(S.settings.roles || {}), [name]: role }; Store.saveSettings(); toast(`${name} can now sign in`); }
    catch (e) { toast(`Couldn't invite: ${e.message || e}`, true); }
    el.disabled = false;
  },
  openAtt: async el => { const a = byId("attachments", el.dataset.id); if (!a) return; const w = window.open("", "_blank"); try { const u = await attUrl(a); if (w) w.location = u; else location.href = u; } catch (e) { if (w) w.close(); toast("Couldn't open the file", true); } },
});
Object.assign(CHANGE, {
  restoreBackup: async el => {
    const f = el.files[0]; el.value = ""; if (!f || !guard() || !needRole(isAdmin)) return;
    let data; try { data = JSON.parse(await f.text()); } catch (e) { toast("That isn't a HEX CRM backup file", true); return; }
    const cols = COLLECTIONS.filter(c => Array.isArray(data[c]));
    const n = cols.reduce((t, c) => t + data[c].length, 0);
    if (!n && !data.settings) { toast("No records found in that file", true); return; }
    confirmBox("Restore backup?", `This loads ${n} records${data.settings ? " and your settings" : ""} from “${esc(f.name)}”. Existing records with the same ID are overwritten.`, async () => {
      toast(`Restoring ${n} records…`);
      if (data.settings) { const keep = window.HEX_USER ? { users: Array.from(new Set([...(data.settings.users || []), ...(S.settings.users || [])])) } : {}; S.settings = { ...S.settings, ...data.settings, ...keep }; applyCustomFields(); await Store.saveSettings(); }
      let done = 0;
      for (const c of cols) for (const r of data[c]) { if (r && typeof r.id === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(r.id)) { await Store.put(c, r); done++; if (done % 50 === 0) toast(`Restored ${done} of ${n}…`); } }
      toast(`Restore complete — ${done} records loaded`);
    }, "Restore", false);
  },
});

/* =====================================================================
   HEX CRM — ease-of-use layer: quick create, one-click status changes,
   status paths, lead board, row actions, duplicate check, getting started
   ===================================================================== */

// fields shown first when creating a record; everything else sits under "More details"
const QUICK = {
  leads: ["fullName", "company", "phone", "phones", "email", "city", "state", "adName", "productId", "trucks", "devices", "leadSource", "leadStatus", "nfd", "rating", "owner"],
  contacts: ["firstName", "lastName", "accountId", "phone", "phones", "email", "title", "owner"],
  accounts: ["name", "phone", "industry", "type", "city", "owner"],
  deals: ["name", "accountId", "contactId", "amount", "closingDate", "pipelineId", "stage", "owner"],
  tasks: ["subject", "dueDate", "reminder", "priority", "related", "owner"],
  meetings: ["title", "start", "end", "location", "related", "owner"],
  calls: ["subject", "callType", "callStart", "duration", "result", "related"],
  cases: ["subject", "accountId", "contactId", "priority", "status", "owner"],
  products: ["name", "code", "unitPrice", "taxPct", "category"],
  campaigns: ["name", "type", "status", "startDate", "endDate", "budgetedCost"],
};

// status-like fields that can be changed with one click in lists
const QUICK_SET = { leads: ["leadStatus", "rating"], deals: ["stage"], tasks: ["status", "priority"], cases: ["status", "priority"], quotes: ["stage"], proformas: ["status"], campaigns: ["status"], accounts: ["type"] };

// step-by-step status path shown at the top of a record
const PATHS = {
  leads: { k: "leadStatus", steps: ["Not Contacted", "Prospecting", "Engaged", "Qualified", "Negotiation/Proposal Sent", "Closed Won"], other: ["Closed Lost", "Junk"] },
  tasks: { k: "status", steps: ["Not Started", "In Progress", "Waiting for input", "Completed"], other: ["Deferred"] },
  cases: { k: "status", steps: ["New", "On Hold", "Escalated", "Closed"], other: [] },
  quotes: { k: "stage", steps: ["Draft", "Delivered", "Negotiation", "Confirmed", "Closed Won"], other: ["On Hold", "Closed Lost"] },
  campaigns: { k: "status", steps: ["Planning", "Active", "Complete"], other: ["Inactive"] },
  proformas: { k: "status", steps: ["Draft", "Sent", "Accepted", "Converted"], other: ["Expired", "Cancelled"] },
};
const BAD_END = new Set(["Expired", "Cancelled", "Junk", "Not Qualified", "Junk Lead", "Lost Lead", "Closed Lost", "Deferred", "Inactive"]);

function optionsOf(m, k, r) {
  const f = fieldOf(m, k); if (!f) return [];
  if (f.t === "stage") return stagesFor(pipeIdOf(r)).map(x => x[0]);
  return f.o || [];
}
function pathBar(m, r) {
  const P = PATHS[m]; if (!P) return "";
  const cur = r[P.k]; const idx = P.steps.indexOf(cur); const off = idx < 0;
  const dis = canEdit(m, r) ? "" : "disabled";
  const steps = P.steps.map((s, i) => {
    const cls = off ? "" : i < idx ? "done" : i === idx ? (s === "Closed Won" || s === "Completed" || s === "Closed" || s === "Complete" ? "won" : "cur") : "";
    return `<button ${dis} data-act="setField" data-m="${m}" data-id="${r.id}" data-k="${P.k}" data-v="${esc(s)}" class="${cls}" title="Set to ${esc(s)}">${i < idx && !off ? "✓ " : ""}${esc(s)}</button>`;
  }).join("");
  const other = P.other.length ? `<button ${dis} data-act="pathOther" data-m="${m}" data-id="${r.id}" class="${off ? (BAD_END.has(cur) ? "lost" : "cur") : ""}">${off ? esc(cur || "Other") : "Other"} ▾</button>` : "";
  const convert = m === "leads" && canEdit("leads", r) && canCreate("contacts") ? `<button class="go" data-act="convertLead" data-id="${r.id}">Convert ▸</button>` : "";
  return `<div class="stages path">${steps}${other}${convert}</div>`;
}

// list cells: status pills become one-click dropdowns
function cellVal(m, r, k) {
  if (k === "leadCreatedAt") return r[k] ? esc(fmtDate(String(r[k]).slice(0, 10))) : "—"; // lists show the date only
  if (r._m) return showVal(m, r, k); // a converted lead's row: display only
  if ((QUICK_SET[m] || []).includes(k) && !S.readOnly && canEdit(m, r)) return `<button class="pillBtn" data-act="quickSet" data-m="${m}" data-id="${r.id}" data-k="${k}" title="Change ${esc(fieldOf(m, k)?.l || k)}">${showVal(m, r, k)}<span class="car">▾</span></button>`;
  return showVal(m, r, k);
}
function quickSetMenu(el) {
  const { m, id, k } = el.dataset; const r = byId(m, id); if (!r) return;
  const items = optionsOf(m, k, r).map(o => ({ label: (o === r[k] ? "✓ " : "") + o, fn: () => setField(m, id, k, o) }));
  if (m === "leads" && k === "leadStatus") items.push("-", { label: "Convert to contact / deal…", icon: "convert", fn: () => convertLead(id) });
  if (m === "deals" && k === "stage") items.push("-", { label: "Close as lost (with reason)…", icon: "x", fn: () => dealOutcome(id) });
  showMenu(el, items);
}
function setField(m, id, k, v) {
  const r = byId(m, id); if (!r || r[k] === v || !guard()) return;
  if (!canEdit(m, r)) { toast("You don't have permission to edit this record.", true); return; }
  const next = { ...clone(r), [k]: v };
  if (m === "leads" && k === "leadStatus") {
    if (v === "Closed Lost") { askLostReason(next); return; }
    next.lostReason = "";
  }
  saveRecord(m, next, false);
  toast(`${fieldOf(m, k)?.l || k}: ${v}`);
  if (m === "leads" && k === "leadStatus" && v === "Qualified") setTimeout(() => toast("Qualified! Click “Convert ▸” when you're ready to create the deal."), 1600);
}

// a lead marked "Closed Lost" must say why
function askLostReason(rec) {
  openModal(`<div class="mh"><h2>Close lead as lost: ${esc(MODULES.leads.title(rec))}</h2><button class="iconBtn" data-act="closeModal" aria-label="Close">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="fg"><div class="fi w" data-fi="lostReason"><label for="lrWhy">Lost Reason <span class="req">*</span></label><textarea id="lrWhy" placeholder="Why was this lead lost?">${esc(rec.lostReason || "")}</textarea></div></div></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="lrGo">Mark Closed Lost</button></div>`, "sm");
  $("#lrWhy").focus();
  $("#lrGo").onclick = () => {
    const why = $("#lrWhy").value.trim(); const box = $('[data-fi="lostReason"]');
    if (!why) { if (!box.querySelector(".em")) { box.classList.add("err"); box.insertAdjacentHTML("beforeend", `<span class="em">Lost Reason is required</span>`); } $("#lrWhy").focus(); return; }
    saveRecord("leads", { ...rec, leadStatus: "Closed Lost", lostReason: why }, false);
    closeModal(); toast("Lead Status: Closed Lost");
  };
}

// ---------- lead page: Lead Information is edited in place and saved with one Save button.
// What is typed is kept (also across live refreshes) until Save; only fields that were changed are saved.
// A Next Follow-up date given here converts the lead into a Contact with a follow-up task.
const leadDrafts = {}; // lead id → { field: value }
const noteDrafts = {}; // "module:id" → unsaved note text
const noteDraft = (m, id) => noteDrafts[m + ":" + id] || "";
const setNoteDraft = (m, id, t) => { if (t) noteDrafts[m + ":" + id] = t; else delete noteDrafts[m + ":" + id]; };
const LI_SKIP = new Set(["counter", "phones", "auto"]);
const sameVal = (f, a, b) => f.t === "datetime" ? String(a || "").slice(0, 16) === String(b || "").slice(0, 16) : JSON.stringify(a ?? "") === JSON.stringify(b ?? "");
function leadInfoCard(r, sec, m = "leads") {
  const d = leadDrafts[r.id] || {}; const cur = { ...r, ...d };
  const dirty = Object.keys(d).length > 0;
  const cell = f => {
    if (LI_SKIP.has(f.t) || f.ro || f.once) return fieldView(m, r, f);
    let html = inputFor(f, cur[f.k], `data-keep="lf_${f.k}"`, cur).replace(`id="f_${f.k}"`, `id="lf_${f.k}"`);
    if (f.t === "select" && cur[f.k] && !(f.o || []).includes(cur[f.k])) html = html.replace("</option>", `</option><option selected>${esc(cur[f.k])}</option>`); // keep an older value
    const hide = f.showIf && !f.showIf(cur);
    return `<div class="fld ${f.w ? "w" : ""}" data-lf="${f.k}"${hide ? ' style="display:none"' : ""}><label class="k" for="lf_${f.k}">${esc(f.l)}${f.req || f.reqIf ? ' <span class="req">*</span>' : ""}</label><div class="v liIn">${html}</div></div>`;
  };
  return `<div class="card sec leadEdit" data-m="${m}" data-id="${r.id}"><div class="cardH"><h3>${esc(sec.name)}</h3></div><div class="fields">${sec.fields.map(cell).join("")}</div></div>`;
}
// one Save for the whole lead page (every section + the note being typed)
const leadEditable = (m, r) => ["leads", "contacts"].includes(m) && !!r && canEdit(m, r) && !S.readOnly;
function leadSaveBar(r, m = "leads") {
  const dirty = Object.keys(leadDrafts[r.id] || {}).length > 0 || !!noteDraft(m, r.id).trim();
  return `<div class="card liBar" id="leadSaveBar"><span class="liDirty" ${dirty ? "" : "hidden"}>Unsaved changes</span><span class="sp"></span>
    <button class="btn" data-act="discardLeadInfo" data-m="${m}" data-id="${r.id}">Discard</button><button class="btn pri" data-act="saveLeadInfo" data-m="${m}" data-id="${r.id}">${ic("check")}Save</button></div>`;
}
function saveLeadInfo(id, m = "leads") {
  const r = byId(m, id); if (!r || !guard()) return;
  const word = m === "contacts" ? "Contact" : "Lead";
  if (!canEdit(m, r)) { toast(`You don't have permission to edit this ${word.toLowerCase()}.`, true); return; }
  const d = { ...(leadDrafts[id] || {}) };
  for (const k of Object.keys(d)) { const f = fieldOf(m, k); if (!f || sameVal(f, d[k], r[k])) delete d[k]; }
  const note = noteDraft(m, id).trim();
  const next = { ...clone(r), ...d };
  if (next.leadStatus !== "Closed Lost") next.lostReason = "";
  // checks, shown on the field
  $$(".leadEdit .fld.err").forEach(x => { x.classList.remove("err"); x.querySelector(".em")?.remove(); });
  const bad = [];
  if (m === "leads" && !String(next.fullName || "").trim()) bad.push(["fullName", "Full Name is required"]);
  if (m === "contacts" && !String(next.lastName || "").trim()) bad.push(["lastName", "Last Name is required"]);
  if (next.leadStatus === "Closed Lost" && !String(next.lostReason || "").trim()) bad.push(["lostReason", "Lost Reason is required"]);
  if (next.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email)) bad.push(["email", "Enter a valid email address"]);
  if (bad.length) { bad.forEach(([k, msg]) => { const box = document.querySelector(`.leadEdit [data-lf="${k}"]`); if (box) { box.style.display = ""; box.classList.add("err"); box.insertAdjacentHTML("beforeend", `<span class="em">${esc(msg)}</span>`); } }); document.querySelector(".leadEdit .fld.err :is(input, select, textarea)")?.focus(); return; }
  if (!Object.keys(d).length && !note && next.lostReason === (r.lostReason || "")) { delete leadDrafts[id]; toast("Nothing changed"); scheduleRender(); return; }
  if (note) { Store.put("notes", { id: uid("not"), module: m, recordId: id, text: note, by: S.me, at: nowStr() }); setNoteDraft(m, id, ""); }
  const saved = Object.keys(d).length || next.lostReason !== (r.lostReason || "") ? saveRecord(m, next, false) : r;
  delete leadDrafts[id];
  if (!saved) return;
  if (m === "leads" && d.nfd) { if (convertLeadDirect(id, d.nfd)) return; toast("Lead saved. Your role can't convert leads, so it stays in Leads.", true); scheduleRender(); return; }
  toast(note && !Object.keys(d).length ? "Note saved" : `${word} saved`); scheduleRender();
}
// convert without the dialog: account matched by company (or a new one), contact, follow-up task; no deal
function convertLeadDirect(id, nfd) {
  const L = byId("leads", id); if (!L) return false;
  const match = S.data.accounts.find(a => a.name && L.company && a.name.trim().toLowerCase() === L.company.trim().toLowerCase());
  const owner = L.owner || S.me;
  // check every step first, so a refused save can't leave the conversion half done
  if (!canEdit("leads", L) || !canCreate("contacts") || !canCreate("tasks") || (!match && L.company && !canCreate("accounts"))) return false;
  const c = convertLeadCore(L, { owner, accId: match ? match.id : L.company ? "__new" : "", deal: null });
  saveRecord("tasks", { subject: `Follow up: ${MODULES.contacts.title(c)}`, dueDate: String(nfd).slice(0, 10), reminder: String(nfd).slice(0, 16), priority: "High", status: "Not Started", relatedModule: "contacts", relatedId: c.id, owner }, true, { createdMsg: "Follow-up from the lead's Next Follow-up date" });
  toast(`Converted to a contact · follow-up ${fmtDT(nfd)}`); openRecord("contacts", c.id);
  return true;
}

// small action buttons at the end of each list row
function rowActs(m, r) {
  const out = [];
  // leads: no row buttons (Convert, call attempt, WhatsApp, Email are on the lead's own page)
  if (["contacts", "accounts", "deals", "quotes", "proformas", "invoices", "cases"].includes(m)) {
    out.push(`<button class="iconBtn wa" data-act="${DOC_MODS.includes(m) ? "waDoc" : "waRow"}" data-m="${m}" data-id="${r.id}" title="WhatsApp" aria-label="WhatsApp">${ic("whatsapp")}</button>`);
    out.push(`<button class="iconBtn" data-act="mailRow" data-m="${m}" data-id="${r.id}" title="Email" aria-label="Email">${ic("mail")}</button>`);
  }
  if (m === "tasks" && r.status !== "Completed" && canEdit("tasks", r)) out.push(`<button class="btn sm" data-act="completeTask" data-id="${r.id}" title="Mark complete">${ic("check")}Done</button>`);
  if (m === "invoices" && !["Paid", "Cancelled"].includes(invStatus(r)) && (canCreateSub("invoices.payments") || canEditSub("invoices.payments"))) out.push(`<button class="btn sm" data-act="recordPayment" data-id="${r.id}">${ic("rupee")}Pay</button>`);
  return out.length ? `<div class="rowActs">${out.join("")}</div>` : "";
}

// ---------- lead board (columns by status, drag to change)
function renderLeadsBoard() {
  const st = lvState("leads"); const rows = listRows("leads");
  const COLS = [...PATHS.leads.steps, ...PATHS.leads.other];
  const colColor = s => ({ "Not Contacted": "#8aa4d6", Prospecting: "#c77700", Engaged: "#4f7be0", Qualified: "#1f9d61", "Negotiation/Proposal Sent": "#7b4dd6", "Closed Won": "#0f7b4a" }[s] || "#d23f3f");
  const cols = COLS.map(s => {
    const ls = rows.filter(r => (r.leadStatus || "Not Contacted") === s);
    return `<div class="kcol" data-drop="${esc(s)}"><div class="kh" style="--c:${colColor(s)}"><b>${esc(s)}</b><small>${ls.length} lead${ls.length === 1 ? "" : "s"}</small></div>
      <div class="kbody">${ls.map(r => `<div class="kc" draggable="${canEdit("leads", r) ? "true" : "false"}" data-drag="${r.id}" data-open="leads:${r.id}">
        <div class="nm">${esc(MODULES.leads.title(r))}</div><div class="ln"><span>${esc(r.company || "—")}</span>${(S.settings.scoring || []).some(x => x.module === "leads") ? scoreChip(scoreOf("leads", r)) : ""}</div>
        <div class="ln"><span>${esc(r.phone || r.email || "")}</span></div>
        <div class="ln"><span>${ownerChip(r.owner)}</span>${s === "Qualified" && canEdit("leads", r) && canCreate("contacts") ? `<button class="btn sm pri" data-act="convertLead" data-id="${r.id}">Convert</button>` : ""}</div></div>`).join("")}</div></div>`;
  }).join("");
  return `${moduleHeader("leads", `<input class="q viewSel" style="font-weight:400;min-width:220px" placeholder="Search name, phone, status, follow-up…" value="${esc(st.q)}" data-input="lvq" data-m="leads" data-keep="lbq">`)}
    <div class="kb" data-board="leads:leadStatus">${cols}</div><p class="hint">Drag a card to another column to change its status. Qualified leads show a Convert button. Moving a lead to Closed Lost asks for the reason.</p>`;
}

// ---------- duplicate check when creating leads, contacts and accounts
const digits10 = p => String(p || "").replace(/\D/g, "").slice(-10);
function findDups(m, rec) {
  const em = String(rec.email || "").trim().toLowerCase();
  const mine = [rec.phone, rec.mobile, ...(rec.phones || [])].map(digits10).filter(x => x.length === 10);
  const hits = [];
  const check = (mm, r) => {
    const why = [];
    if (em && String(r.email || "").toLowerCase() === em) why.push("same email");
    if (mine.length && [r.phone, r.mobile, ...(r.phones || [])].some(x => mine.includes(digits10(x)))) why.push("same phone");
    if (mm === "accounts" && m === "accounts" && rec.name && String(r.name || "").trim().toLowerCase() === rec.name.trim().toLowerCase()) why.push("same name");
    if (why.length) hits.push([mm, r, why.join(" & ")]);
  };
  const scan = m === "accounts" ? ["accounts"] : ["leads", "contacts"];
  scan.forEach(mm => S.data[mm].forEach(r => check(mm, r)));
  return hits.slice(0, 3);
}

// ---------- Home: quick actions + getting-started checklist (Admins)
function homeQuick() {
  return `<div class="qa">${[["leads", "Lead"], ["deals", "Deal"], ["tasks", "Task"], ["meetings", "Meeting"], ["proformas", "Proforma"], ["invoices", "Invoice"]].filter(([m]) => canOpen(m) && canCreate(m)).map(([m, l]) => `<button class="btn" data-act="create" data-m="${m}">${ic("plus")}${l}</button>`).join("")}</div>`;
}
function gettingStarted() {
  if (!isAdmin()) return "";
  let hidden = false; try { hidden = localStorage.getItem("hex.gsDone") === "1"; } catch (e) { }
  if (hidden) return "";
  const st = S.settings;
  const steps = [
    ["Add your company, GSTIN, bank & UPI details", !!(st.gstin && (st.bankName || st.upiId)), "settings", "company"],
    ["Add your team and set their roles", (st.users || []).length > 1, "settings", "users"],
    ["Add starter WhatsApp & email templates", S.data.templates.length > 0, "templates", null],
    ["Add or import your first real leads", S.data.leads.some(l => !/^led\d+$/.test(l.id)), "leads", null],
  ];
  const done = steps.filter(s => s[1]).length;
  if (done === steps.length) return "";
  return `<div class="card gs"><div class="cardH"><h3>🚀 Getting started</h3><span class="pill blue">${done} of ${steps.length} done</span><span class="sp"></span><button class="btn sm ghost" data-act="gsHide">Hide</button></div>
    <div class="cardB gsList">${steps.map(([t, ok, r, tab]) => `<button class="gsItem ${ok ? "ok" : ""}" data-act="gsGo" data-v="${r}" data-tab="${tab || ""}"><span class="ck">${ok ? "✓" : ""}</span>${esc(t)}${ok ? "" : `<span class="sp"></span>${ic("right")}`}</button>`).join("")}</div></div>`;
}

// ---------- Settings → Data: clear all records (start fresh)
function clearDataBox() {
  if (!isAdmin()) return "";
  return `<div class="card" style="margin-top:14px;border-color:#f3c2c2"><div class="cardH"><h3 style="color:var(--bad)">Start fresh</h3></div><div class="cardB">
    <p class="hint" style="margin-top:0">Deletes every lead, contact, account, deal, activity, product, quote, invoice, campaign, case, note and file. Your settings, team, templates, workflow rules, web forms and saved reports are kept. Export a backup first if you might need the data.</p>
    <button class="btn danger" data-act="clearAll">${ic("trash")}Delete all records…</button></div></div>`;
}
function clearAllData() {
  if (!guard() || !needRole(isAdmin)) return;
  const cols = [...MOD_KEYS, "notes", "attachments"]; const n = cols.reduce((t, c) => t + S.data[c].length, 0);
  openModal(`<div class="mh"><h2>Delete all records?</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><p style="margin-top:0;line-height:1.55">This permanently deletes <b>${n} records</b> for everyone. Settings, team, templates and rules stay.</p>
    <div class="fi"><label>Type <b>DELETE</b> to confirm</label><input id="clrTxt" autocomplete="off"></div></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn danger solid" id="clrGo">Delete everything</button></div>`, "sm");
  $("#clrGo").onclick = async () => {
    if ($("#clrTxt").value.trim() !== "DELETE") { toast("Type DELETE in capitals to confirm", true); return; }
    closeModal(); toast(`Deleting ${n} records…`);
    let k = 0;
    for (const c of cols) for (const r of [...S.data[c]]) {
      if (c === "attachments" && r.assetId) { try { const a = await getAssets(); await a?.delete(r.assetId); } catch (e) { } }
      await Store.del(c, r.id); k++; if (k % 40 === 0) toast(`Deleted ${k} of ${n}…`);
    }
    S.detail = null; toast(`All records deleted — you're ready for real data`); go("home");
  };
}

Object.assign(ACT, {
  quickSet: el => quickSetMenu(el),
  setField: el => setField(el.dataset.m, el.dataset.id, el.dataset.k, el.dataset.v),
  pathOther: el => { const { m, id } = el.dataset; const P = PATHS[m]; showMenu(el, P.other.map(o => ({ label: o, fn: () => setField(m, id, P.k, o) }))); },
  waRow: el => openWhatsApp(el.dataset.m, el.dataset.id),
  mailRow: el => openEmail(el.dataset.m, el.dataset.id, { pdf: DOC_MODS.includes(el.dataset.m) }),
  leadMode: el => { S.leadMode = el.dataset.v; scheduleRender(); },
  gsHide: () => { try { localStorage.setItem("hex.gsDone", "1"); } catch (e) { } scheduleRender(); },
  gsGo: el => { if (el.dataset.tab) S.setTab = el.dataset.tab; go(el.dataset.v); },
  clearAll: () => clearAllData(),
});

/* HEXAENNEA logo — the original image, used as supplied */
const BRAND_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAN4AAAAkCAYAAADmboTIAAAACXBIWXMAAAsTAAALEwEAmpwYAAAO8mlUWHRYTUw6Y29tLmFkb2JlLnhtcAAAAAAAPD94cGFja2V0IGJlZ2luPSLvu78iIGlkPSJXNU0wTXBDZWhpSHpyZVN6TlRjemtjOWQiPz4gPHg6eG1wbWV0YSB4bWxuczp4PSJhZG9iZTpuczptZXRhLyIgeDp4bXB0az0iQWRvYmUgWE1QIENvcmUgNy4xLWMwMDAgNzkuN2E3YTIzNiwgMjAyMS8wOC8xMi0wMDoyNToyMCAgICAgICAgIj4gPHJkZjpSREYgeG1sbnM6cmRmPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5LzAyLzIyLXJkZi1zeW50YXgtbnMjIj4gPHJkZjpEZXNjcmlwdGlvbiByZGY6YWJvdXQ9IiIgeG1sbnM6eG1wPSJodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvIiB4bWxuczp4bXBNTT0iaHR0cDovL25zLmFkb2JlLmNvbS94YXAvMS4wL21tLyIgeG1sbnM6c3RFdnQ9Imh0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC9zVHlwZS9SZXNvdXJjZUV2ZW50IyIgeG1sbnM6cGhvdG9zaG9wPSJodHRwOi8vbnMuYWRvYmUuY29tL3Bob3Rvc2hvcC8xLjAvIiB4bWxuczpkYz0iaHR0cDovL3B1cmwub3JnL2RjL2VsZW1lbnRzLzEuMS8iIHhtcDpDcmVhdG9yVG9vbD0iQWRvYmUgUGhvdG9zaG9wIDIyLjUgKFdpbmRvd3MpIiB4bXA6Q3JlYXRlRGF0ZT0iMjAyNS0wNy0xOVQxNDoyNDo0MCswNTozMCIgeG1wOk1ldGFkYXRhRGF0ZT0iMjAyNS0wNy0xOVQxNDoyNDo0MCswNTozMCIgeG1wOk1vZGlmeURhdGU9IjIwMjUtMDctMTlUMTQ6MjQ6NDArMDU6MzAiIHhtcE1NOkluc3RhbmNlSUQ9InhtcC5paWQ6ZTZjYzI1YmQtNzAwNi02MDQ4LWJhOTEtN2JkZTExNjFmNzVmIiB4bXBNTTpEb2N1bWVudElEPSJhZG9iZTpkb2NpZDpwaG90b3Nob3A6ZWM3NDkxOTctMGQ5Zi01NjQ4LWFkMGQtMWVkYTRiMDU1NjVhIiB4bXBNTTpPcmlnaW5hbERvY3VtZW50SUQ9InhtcC5kaWQ6OWM1MmRkNDctMDcxOS01ZDRjLWFmMDgtOThkZDRiMGI2ZmIxIiBwaG90b3Nob3A6Q29sb3JNb2RlPSIzIiBkYzpmb3JtYXQ9ImltYWdlL3BuZyI+IDx4bXBNTTpIaXN0b3J5PiA8cmRmOlNlcT4gPHJkZjpsaSBzdEV2dDphY3Rpb249ImNyZWF0ZWQiIHN0RXZ0Omluc3RhbmNlSUQ9InhtcC5paWQ6OWM1MmRkNDctMDcxOS01ZDRjLWFmMDgtOThkZDRiMGI2ZmIxIiBzdEV2dDp3aGVuPSIyMDI1LTA3LTE5VDE0OjI0OjQwKzA1OjMwIiBzdEV2dDpzb2Z0d2FyZUFnZW50PSJBZG9iZSBQaG90b3Nob3AgMjIuNSAoV2luZG93cykiLz4gPHJkZjpsaSBzdEV2dDphY3Rpb249InNhdmVkIiBzdEV2dDppbnN0YW5jZUlEPSJ4bXAuaWlkOmU2Y2MyNWJkLTcwMDYtNjA0OC1iYTkxLTdiZGUxMTYxZjc1ZiIgc3RFdnQ6d2hlbj0iMjAyNS0wNy0xOVQxNDoyNDo0MCswNTozMCIgc3RFdnQ6c29mdHdhcmVBZ2VudD0iQWRvYmUgUGhvdG9zaG9wIDIyLjUgKFdpbmRvd3MpIiBzdEV2dDpjaGFuZ2VkPSIvIi8+IDwvcmRmOlNlcT4gPC94bXBNTTpIaXN0b3J5PiA8cGhvdG9zaG9wOkRvY3VtZW50QW5jZXN0b3JzPiA8cmRmOkJhZz4gPHJkZjpsaT4wQzZFQjFFNDIwQkM4ODM3Rjk2ODE3QzFCOEI2NzQ4MDwvcmRmOmxpPiA8cmRmOmxpPjQ1MDJGREY1MzMxQ0MxMUM4RjNGMDgyRkI2MTVEMkU3PC9yZGY6bGk+IDxyZGY6bGk+NzEwNkYxQjQ2NUFBRTIzNkI5Q0JBNDdCNzA3NURGNkU8L3JkZjpsaT4gPHJkZjpsaT43QUYyM0Y2M0I3MUExOEE5NDQxQTY3RjBGNUMyREVCNDwvcmRmOmxpPiA8cmRmOmxpPjk3RjQyNzQ5RDdCMzNBREUyMzM3NTEwMTJDNEVFOUNGPC9yZGY6bGk+IDxyZGY6bGk+QjFDMzFGNjBBQzkyNjhGQjZGNTU3QjlENjA1QThBQTQ8L3JkZjpsaT4gPHJkZjpsaT5DNjI0OTc1OEU4RjgzM0YwMTFFNkVEQjRBQ0M3ODJDQTwvcmRmOmxpPiA8cmRmOmxpPkQ4RTczQTE5NUJGMTY5MEFGMzA0Nzg3Qjk0QTlFNTM3PC9yZGY6bGk+IDxyZGY6bGk+REI4MDk5M0M4M0JDMjM4NDBDRDhBQkM1RkI5RjdCQUQ8L3JkZjpsaT4gPHJkZjpsaT5FRjVERkI5NTIzRTcxMkE2REE4MDMzNDVEREYxNDJFMzwvcmRmOmxpPiA8cmRmOmxpPkY1NEY1Mzc5NEJCOEEyOTEzRDA1MTEwODQxQkU5MUI2PC9yZGY6bGk+IDxyZGY6bGk+YWRvYmU6ZG9jaWQ6cGhvdG9zaG9wOjU4NTMyZWUxLTVjNGItNzU0OS1iMmUyLWNlY2U5MjE2NDEzOTwvcmRmOmxpPiA8cmRmOmxpPmFkb2JlOmRvY2lkOnBob3Rvc2hvcDo4NGYzNGJkYi0yMWRkLTExZTYtYmMxZC1iNjNkNDc1ODVjNDQ8L3JkZjpsaT4gPHJkZjpsaT5hZG9iZTpkb2NpZDpwaG90b3Nob3A6ODVjMDljZWQtYzM5Mi0xMWU2LThhNjUtODA4MTJkYzRjOTJiPC9yZGY6bGk+IDxyZGY6bGk+YWRvYmU6ZG9jaWQ6cGhvdG9zaG9wOjkxMzE2MzQ4LTE4M2UtZTg0Ni1hOTU5LTE0NzliNWQyYjljNzwvcmRmOmxpPiA8cmRmOmxpPmFkb2JlOmRvY2lkOnBob3Rvc2hvcDphMDE0ZjM3YS03MzBmLWE1NDYtOWQzZi1hZjZmN2E2MjhjMzE8L3JkZjpsaT4gPHJkZjpsaT5hZG9iZTpkb2NpZDpwaG90b3Nob3A6YTBkYzY1MDMtMTdjYS1mMjQwLTkzNDMtZTcyMmRlNjAwMDE4PC9yZGY6bGk+IDxyZGY6bGk+YWRvYmU6ZG9jaWQ6cGhvdG9zaG9wOmMzYzE5M2Q0LTUzYjItOWE0NS05MTY4LWIwYTVhYmVkZTgxMzwvcmRmOmxpPiA8cmRmOmxpPnV1aWQ6Q0Q4RTA1RTYzQzk2REYxMUJCNTBGOTJCRTI0MEU5MTY8L3JkZjpsaT4gPHJkZjpsaT54bXAuZGlkOjAzZjJmOGU4LTlhMDQtNWI0MS04YmZiLWU2ZmM3NjY1NTljNjwvcmRmOmxpPiA8cmRmOmxpPnhtcC5kaWQ6MUE1RURBRUZGNTk2RTIxMUE3MURENEMxQUMxOEQzQzE8L3JkZjpsaT4gPHJkZjpsaT54bXAuZGlkOjMwMjVERTYzNzlGQkUzMTFCRUIwOTc5ODA0QUE1ODc1PC9yZGY6bGk+IDxyZGY6bGk+eG1wLmRpZDozMTc3Njk1ODhDOTdFMjExQTI5QUMyQTQxNTlFREFCMzwvcmRmOmxpPiA8cmRmOmxpPnhtcC5kaWQ6NDAyMGJjMDAtZDBlMC1lODQ3LWIxNmMtMjFiZjU1Mzk4YTFlPC9yZGY6bGk+IDxyZGY6bGk+eG1wLmRpZDo1MTFlNTVkMS1iYWRiLWEyNGYtOGM4ZC0wODg5MjhiZWRjZjk8L3JkZjpsaT4gPHJkZjpsaT54bXAuZGlkOjZBRTVDQzI2MDMxRkUzMTE5MDQ0ODc2RTVERkE1RDIzPC9yZGY6bGk+IDxyZGY6bGk+eG1wLmRpZDo3MjVjNTgzYy00MDY2LTIzNDgtYTkzYi1hMjk1MWIyNDAzNGY8L3JkZjpsaT4gPHJkZjpsaT54bXAuZGlkOjgxQUFEMTA5NTZFQ0VCMTE5NDY3Q0E0N0RFMUE3QURGPC9yZGY6bGk+IDxyZGY6bGk+eG1wLmRpZDo4MjIxNzY1MUQwMDJFNDExQjQwNzhGODNDRjRFMTVEQTwvcmRmOmxpPiA8cmRmOmxpPnhtcC5kaWQ6OUZFQTE2RDhENjk2RTIxMUIzQUVCNUU5QUFDQTM5ODE8L3JkZjpsaT4gPHJkZjpsaT54bXAuZGlkOkNBMEFGOUFCNDM5OUUyMTFBQ0YyRTFERERGOUQ0MUJGPC9yZGY6bGk+IDxyZGY6bGk+eG1wLmRpZDpEREE1NDA4RDRCMDExMUUyOTZCRTg3MUY4Mjk2MjY5NzwvcmRmOmxpPiA8cmRmOmxpPnhtcC5kaWQ6RTlBNDI5OERBQjk3RTIxMUEyOUFDMkE0MTU5RURBQjM8L3JkZjpsaT4gPHJkZjpsaT54bXAuZGlkOkVCQTQyOThEQUI5N0UyMTFBMjlBQzJBNDE1OUVEQUIzPC9yZGY6bGk+IDxyZGY6bGk+eG1wLmRpZDpGNTgyMEM5MzIyM0E2ODExOTQ1N0RFN0RFQjJFOUFGRjwvcmRmOmxpPiA8cmRmOmxpPnhtcC5kaWQ6RjgyMEU0ODZEMDAyRTQxMUI0MDc4RjgzQ0Y0RTE1REE8L3JkZjpsaT4gPHJkZjpsaT54bXAuZGlkOmFkM2I5YjhmLTAwZTYtOTI0OC1hMzJkLWZmODI1MDRlZWJkYjwvcmRmOmxpPiA8cmRmOmxpPnhtcC5kaWQ6ZDVhYTU1NmItMWQ0Zi00ZTQ4LTllNmItZDE0Njk5OTNkMTIwPC9yZGY6bGk+IDwvcmRmOkJhZz4gPC9waG90b3Nob3A6RG9jdW1lbnRBbmNlc3RvcnM+IDwvcmRmOkRlc2NyaXB0aW9uPiA8L3JkZjpSREY+IDwveDp4bXBtZXRhPiA8P3hwYWNrZXQgZW5kPSJyIj8+FHQbMQAAH1xJREFUeJztnXmYXVWV6H9rn3OHqlSlMgAmQEhIDFOQwQENgooMjkFEGxCheaj9ngqOjQPd0rY+UbDF1gbsdmoVZWoEBZoHSiMqgwOi0CrIFIYkJIQMlZrr3nv26j/WPvfue+pWUoHC7/N7Wd9X3z1nn73XHs6a9lprnxJVZQfsgB3w54W0WHCJvBpF8Age8AgADWCAhDGETaQM4agh1BEaoZ4CgY3fCrwSeB8QMIBr/ikZwkwazKFGitJD3dpLXleb7bYFd+vs5rW10cJ9+3X827rWCeUSlbtoDnFZXsdFz+J5SnSd12+/nvhMomf5XBR7WSW0Obt4/DHk+GKROtlaKtCFp4IyimMcaaurhV/Cey4+i8fUQMiiPj2gEX0oNOkrv9ZQL64rQC3Ql0Tlcb1iG23et2i31W/7GCbOzfrxYQ6TrdfW4Gr9wTZqGExgvGmA5cBV4doBZzwHfeyAaQIBxnCMRfc74LkHt+0q2wXLgTuBrwIvBt4LfGOa+9gBO+AvHqZT470C+JnAJcC7gV2BFwF3AyXgtGnsawfsgL9omC7Ge6XATzGmOw1YpbA7sBhYAjwS+nr7NPW3A3bAXzRMB+MdKfBfwNcE/o/CQwplgX8CVgL7AIuAxzDT9m3T0GcR9sPM3Ax4vPDMAXuFsfweeC0wCqwr1KtggqIfuAzYBXhjKH8Y8y/FMA/owbR5CjwJbIz6fBBYC/yvcP8Itm+PoQfYGfghMIKtzdMB527AAPADYBA6buxfBMwC7on67gRHYAJwDFhTeFYC9ghjrGBr+Giom/tvfh3GcDy2Lv3AUxEOh63Pzwq48zXsCjjnAN3An0K/SyfB5YFb84LgaHke8IYI19xwfU/Ad3z0bLwwjp2BmUAZe1dPhz419Lceo42twauABPgNsGUbdbcJz5jxAhEc5eBm4GvaYro9tYW3prYoBwjsC9yPvdDTn92wO0IXcILC4R0cBN/EGFKxF3828PwOOC4A7g3XuSPxAOArHepeib2EOWIMeyK0OSe+C3I6aDdwCvCSwnMEngD9BC2eGgO+jRHVF4E/RM9I2vvvDf0D/Ap4WRvmds+uAjOADwLLYiRhPB9RY4SdgEOAwwpzfSNwQ0C6i8BXtOCHCd7ATwH/6NDco6iYEF6icBEmfL4ammjo7yJBk9ynnI9c4TMK5yRo7mFU0DLIYgzXA9h7zXElAosVvpLjiFbhJuAW0FkgC4BTaR//zzEvfHFdcthPgyAQuEynwXKTYhxvquGEQdxRGdzskX/zyHs8PKHI7gpO0dNBLlST6GcCFwocCPqUwjoHP82Qo2fSaExzOGFngfUFohvBiC52v78NuKwQTvgN8JL2UIKNA3jMwcJC2csF7ozCBksd/Mihe4bQwGXA2xOUxPDf4+DAQpjhfoH9BCWlGaa4QeDzAj/LwwmKMV05CiUAZwhcFIVAFhFp+zzMkV8HOAL4SaHsYWBpQZuehgmAvL9jgesjbIsUHo3bRC76YwWu9yGkYM8EhYsUvufhl4VwwvMVHmoPKTSfrRD4Tw/Uw+oEnN9QuNAj9xZDEgq/VnhJHGIATvBwVRRSmK02n5eHsV8f5ohgKj9rD6ucr/DRcD2uUGUSmGo44Rl5NRWOcXBzChen6HtSdG0C8xJwCXqSg393aNWBOvQiQd8OOirogrAUQw5tSDshTRcUUQ5i0jyGTvMeyBvn0tK1CLe/WFlgl7xeeEEPYdpxbagylA8kMYZ6faE9wL6CnheVngtcopHJlvdRmrhSby4IpuPimziuFkHaoaxZLyr/DqYV8rJajFdt2/DNSQTjdR7ZA0xY+Bbx3w705/HKKI62GvhRp/EA12ewwIWB+1abewSyJIpXRquzpcMc5zjaSjdjWv2ucD8WV+4g8k+JriuYyfus4Jkw3mtT9EcJfCmFM4PUnp2g5QT/FoHLgQ8BVUFXiimxyxza4+CuBC5ysCJBex360WmOG6VMZLxOvN057hw1cO3N2uqHJ1keMFc4QGEPgSEJJovAPDO/mibUk7SkZoz0YwK9QfpuULiyOOBSGFxUvhQ4slDvzKK27jBN12HiMZo+4Ohw/T3gC+1DbbY+ADiPwJwd4Gd57cjcS3MEBWZ5kcBnpYP5FuZwWyNoH9csa+6rSdBYs7UNsjjHUOelwEGh/Mjwu7CtYju8HPPQx/DBDn1sF0yZ8YKaXpHAjd34C8r4D6Xoowm6T4JWE/QMge87OD2BL2HW6RIH9yV4dfBbgQsdvM/hceh9Vfz5wOXTqPWkw9IVhHmzrFO9reBtv9F2R8mhwB5BOz2EOUuW5UTnkZxo/gl7XkR+L1D28M9motkfGHUlaNErc6S0twfbs+6/lTlMNsd4weYCb4ruP4JpuyJeh+17vgdc06GDRQrX2nq0bVE70ZsD9sZM8+uKQxJjimt9O66IByfAtuZ4BMbsYNbQxZiZPhmS0zrgezW2Vs8YpsR4gaCOTdDrErigCz2riq4SWBTSmF6awD0JkMI+FTyVQCqCLkvgUUF/KPj3OytfnaC7l9G3AScpXP1sJjGF4dcKb2P02WpageHo9mSBVUYcALxf4Wt55542SnlLB3R7AvMj3M19RhrM8eivT82cur3DHJpZQjmltdLaJqXULLo+Djiw8PzdBFM7wuOBWdF8VnXAe6yHv8s1lU7OKF5gdrAc3iSwukPFYz18NMc1+VQmhbHcZMecYLFH+2yB84kcjRGX7gz8DrivgM/xLOPSU9V4K1K4toz/vKBnVfCbSugugCRwdgK/TNH+BN1F0I8pcnUCVMgQk9aLBX1zgu5u0l17y/gFKf4Kj76ohD/ewQ+mR/NNeCcl4GDMm7e/2m8nj+b2wkLgjYr8FjgceFwxZnFGiJ+PK0c5mL8HvgztuYJi4ZjemEmiPU0My8Xc3+/rMKaTi1mJU1hTB7wQ024X0C5QAL5FyD7KxxNwxuGVV02C+1wsfAMTnLItUGhI6/qVE54anK9wdKi3vd74+QpHg96EmZkPQ5NSBjEPcqOwNUBMEP0C+PsOOE/fzjG0wRQYT48XMwE+W0E/lqL9giZVfKWEf2OCP8+hZwv8wcHBgh4i6PEerhCYmzQJTgE+q+gBCfqyWdRXC6oCu1XwvYoeR9PUmFZwwO4KC7Cg/m48SzMhkEIf5pE7mEhrxA4XQUlQMizp1pwBisAHNbz8qN0MgW/kbfN9kM99nS2dtViNse9R89jGDDwTS1BvjqX41wFSzNQ6IjzfUGyfw2RqRi1G+tZ4LNGzG0HTIHCKTq42CIS/EuS4SarcFDyK92AxuanCTCyO+ZpwX8v728Ycq1gI7JYOOPdnonUwZdgW453g4GpBPyPw92V0sIxmivRV8SeV0OsFNEHPc+i5gl7l0Lsc+q8OPVHgMIeS0iBI37ME/YXD3wO6awNOK5Ndl+KXe6QXYQXw42c6GYMJ5DWGuYtvAm4Sw3/HNGjXXwFfEkuV2wTMBtuPBXgdFuAmwyK6hZf69Q44TwB9Zcwq+d4ulMwF8VhwHjrHF98Z33TyNBXKxrB92uvD716FJt1hLu0ujADRnK4G/rXDeMBigPPp4B2Ox+iChvZwLc25ta2aw/bPu2JrPlX4b4F/w6yUIUwAx7M5BnhFfh96fAGwRSx8MBj6LcIz1nqTMp7AWx1cKfBJB+cIOiToSBk/18G7Erg8Rc8W9PcOxgU+IdDn4O8EfY/AOcC1oCVQnJmd60EOdegjoGtALymjJwE/VtGXKtpnJgHXP9MJTTLHonTszS+eBQPOBhD0Nsx03KtgIn5ZkZ5cW6VN409QOArLYb2yiFTgP1rHiibAUjWP5lFq0rtDtoq8lkBYW4NIC7qIGc/BEh5iOBX45GR4crbIDMd7MdOsCMco/DMWhph0POZ9aQqbMzDhVoTXYCbsQ5F5ujWNDjDTtJs8ge29l+TtAo4vKiwo4HgBcIjC68Roci0T4X+376CnvvXsxHgC/C1wlcDHnS3Yg8AfPMxP8e8V/Ncd/qwyeh7IAcAWQTc79OMOPRf0k+A/E8Kd/SC/sWFlKJ4Uv5+gtzi8JmT/mYm+Ri3t7GTQ3UDfiMV9noFJ+GzdJhOh0wtViFMPblcYyJnOw/sxBrlPsUXOMzAyWKbI6zDz5W/imFHAtwvwD3lZfM5RzQmTp6+NYdkUT3QY3ls7lE0F1mPvIZ7zp9kKTbfIrUl8r8W0ShF645vJmCWP1wXhdcwkuCrxGKdA9nE3/0X7mr0B2/ff26HdT7D0wnHM61ocS5fCiikw/gTo6N4V9N3BrDhf4WiFpR4+7sE79OISujKDC/LDjorO96AZ+jmPfgT4tKIp8KhACfRFmPZDaCB4GqhLxCPi0zo85lEU3Rt4Um2yB+Xactt/TSjmQjLJmkzCS5OCdqqUIxY7lXF/SDKsYk4KCHu/3DOZ2b7wwx4uVnPCDAKfiAcYfj8lsCDeg6gphH3VzLmfisXKfqXtGSbhV96zrXlMAhuwRPccTsMEQdGrp0AdWgsejXWA1l4qhjanTcQkYWliRrJwikcGtOWciWG0oKnjl6wxrmKftufkJxGhfCc8G5dWu0WYT+AaLPn/55gi6LQN6uTk2iZ0YrwM2Bf0l4qqhxsU3i3oraDHKCxI8Ys9XN5A8Xg0tHFwKugXFF9SdKWHRRmUFWaopeRcK8jOGTyciT9CUGnACzz6gMIHPHzIQ03QpwSdw8RE5m1Bh60UjkAkETQ9clIoyx0bWbsM7cTQ4UHrtHSAmzHBPU4UsA7el88DVyisbBGGnovlZLZK7OeHedvQ+VEKmyNzNYfvdxjfXoSNv7Y/LCYPt0GB+Q+ixdT1vN8AYzmh59opz0IKmupOTOsHfNKG39MKiAMNkAZBJDeAUhhxwHUHkxB3zij5qf8AWae62jaSJlxCy6pKcpxigfXx9rZACBEV4Ggs+Xu7YLI9XgNYrvAw6BjwVYUzFX6UITupqeaTgEvtBSgOngL9Huh8YBPoTEWd4j+hcKzCbG/xmPWZsEQs2H1YA3ebwt9m8C8eGqADmLu/NsnYtgav1omMtwvmyYzhwA5tl0vB5R0Itg84qIPazHLWDM8WK/wCJE8wrgD14DDoU+TXwF4KN+dtjEIELCE411Zg1y8U+G6E/+vxPKLx3K/hPRa03veJ9rah/os7zON5E9vyJix+FZu/cZ2jgc8SeSmNkVrM5+FCtQB7DrvlOGItiaVuneGhkkXlZRPoOfNdBFwZCZxmJkkWykK8sqQh/zKGonbEEr2vIsq8UWiEUMIcLNFhuIPWvG8Sk2HCXn1bsK14yFKF+zxePYjCuOJ+ByxQ5HkN5ClBFzjkVeN4X0MQJFEYEVwXFi7I1LJTXoUw16O3Z8h+Hne4oj/38EGQLwt4QZ9ysBCko9Ta2jgxKbVC4I+FZw7bM12LueBXiJ0UKNZLMWK6B0t7mwO8WS3L4UEirRk03CG0jrnMCv3vjzECCuvFTJaDMWLYV+EGB+9Q864+ia3pm7A+/pjjxvA7hdeInaToCvNYJubAuBk7CXKqWPrW74mYLzDrLEHOB70UE6SHYXumtn4w8/Kk0H4GdtzpZGCdmvMmAbk31D8mzPFYLAH+POyUwLUKT+VerDq5FuRUtSD0QrWczKaGxLI/DgJer9Cj8DmBP6lZWGvSMOkRBG+a6iRMCC5SWJfvp8N2Z04Y0zJgtU48wrUE+CuBbrXQwksxE/ZPYSkGQZZh8cjl2Fbn1WFNrsbM51OxeGeRbsAyb/4vZsbe2eH5BOh4OgFyiWzukAz+2yMvyKAH5BXAbf0kb9iEuwLkqxm8exSl3vLeJXXkftCliooIp3j0uwKnKP5SYEUv2XW9ZO9T9CJABV2TwKISNFJk8mhrB7hb58zGXvA6YCA2xIJU3RU7NrIZmC9GBM3sFdNcipi7uSTwsEBVYKGggwJPtvuuFIH5zrxl3qHewWaBTbnkDxK4z6HzHAw4WCtot7O9w5oUhsLeb7Ggwy4Qbo4/yjhZLGjm7ORBl1jS8NOCbgaWCowJrIrVfHS9h8AoduZjVpj3SIclzEMIihHtam0zz5srugdQUTvTN6J236Ww2sNwD0Idi1mWEIaC1gJparko8393hS4PaxQZ8bDAQ7eHNSVkqBvHAJ5xUgSohdB2y7QFh2McyNCqIAs9jNopGTMqo1DMTgpzFbwiqjCgsD7W8h6Zi5mdA5jQ6VOzBlapWV/PB7ZoYfsTGa97AiPX6DXx2cJJYUqM1wDqyL0ZcoCC8+iJm0kvHyY528N5Y+hShVPryD9k4igpZHipo3cjzMOI5z2CflHQbyl6ehf+zBlkFwPqkFUpukeKHY/ZHsYT4Dc6p1A2gfHarjv9xl8ZcwhJ+Iu/+kVYmSTc578+ONMruNC2ufeliuDNmUQJ6Aqjy4/5jOHJUGYgVBBGQ8ueIMTMYeMZC3PqxZEAo2TUaMVKuhFcGGUDZdQEJlVa6hJs45JgNuIgSh2YgVBFGAntJIy7GnZuYwjjtGKKLupPQ/kMHGvTjOsOHMV54dAHK+wxnDIQMlXLmI+7jjIKlCPmrCNUyM8PCDU8K3et8fDCUboHS+x/Xw89PmUMzxieEo4UYWNXHTeWUNGEGp6UBA+Mk6EICUlgWssncrSOFjWab6jJeG00FJumWihvr9fe7hq9hqnAlFNvFA6sw50efDhrdVYdLmjY2aYHMkSAfTI4oS4Op6oqvAwLQP4SOEjgFQKnC7yrgXyzgSjwRCnKDp8qCFAKCzxdoEApEMB4pUGjq3UEE6eU6o6kIdSrketFoG9zSgXHpt4aWUlxqvQOppQbwtpZNXqHE3aulximwZpZNbrrjlXPq5F65eDHuqkirK3WGOnyLNhcohthXXeDsYqionTVhAVDCQ5hZV8d72DR5oQ5gTGHUR6ZmVFPjCxmjzjmjyd0IWwg48G+jMwposLOQ47RkjJYVZZuTtgJ4bFyxlMzPQs2JczzjgxYm2Y8NNOTemHnwYS+zBwfOQM9MaPBSEVJG0FIJhl37FnjsZ0zShlcPbvBoQ9VWb6qytPieaKvQbUupA2hZzxhoOzZ3JMxf1OJWSSs6arTKEEtUf74/FE2zK6TNITBnjFGZjTYqb/MwpVdzKyX2FJqsHL3UR5fPMKMgZR97u2jp1bm6Z4xGokya0sVEDb3jKNO6RmoMFZqMNrbABVc3dE9VCYloTbBKv3zwJQZL6j5Q2u4Xzvk9hpywbidvt7ocU9k8K4M+bHA9aAr6pLg8I8J+qiiBynuVMEfJ7Yv+V4dpzV0ZRm/ZHsHnXu9BiizQSc9k7hd4BDKpNRdxrp9NzO00xiaqwkFFSXJHC4T6mWPqBlw6qB3c4k0E7bMrpM5I/7u4YS0IWzpa9A9krDHuiob+mpsmFunVBfGykqWKIM9ntnDCQ/tOs5Ql2fRuhLVhvDoLnXqqXWeZMKeG1KSTHhgfp1aquyztsThj1bor3h+tajG2llZPlSqDThgdZndhxy/WlBnTV/WFCCzRx3jiTLQpbxgTcr8Ycddu9fZ0OOZtyXhsEdL1BzcsaTGQFVJPPSMCws3pRz5YIUnuzLuXFzjsbkNGg7SsPmvh+vnbbFFGysrdywdY0OPZ0uXZ/2sjEodSg2hbyxhsOLp78nYY12JvrGElfNqNFJFVfEJ9A4lJpaB0a6Mh/uG2dhXY25/mQ2zawzObFAedwzPbHD/Qf3MHCyzYecxspJnlye6cZlj/R4WwejpL1OrZIz3mKgXL8zYWGH26h56NlebWvLPCdtjajKKUMMxQMJm3IvVTvGuz5DlDZERD3uD/MnDZYoerOZc6Fb0TaA/FPQ00EsENEEf6qaxVxcZJeyg57ZMzTQYBMOU2KRVtlAiC+Nqm9R2mpoVUjIaDCwYoX/XYcZ666S1BMmkra2KomIvrrWAUC97vCjlmkNUUIEsUbxTSjVHo6SMlzylhlCuO7woScAxUvU0nNI97kgzYbjq8QLd467pivMORsoeFegZM4NyuKKU61BP7PmMcWkyVz1VxlIzAUsqdEdnM2qJ4hRKmTBYVWpO6akJ1bowXLF7h1DKoKtucxlLlVoK8wYcgxXPQJfSN+pwnuYXAySsRbwuXmCwy1POhEpd8ALeKfVESTOh3BBGK556YvN3XkAgyVp4Y3y1slJPPeW6Iw1p1bb+SiP1lMdt/WtVY6LyuAMVGuUMlwlJw5kvXZR6NcN5ofepLvrWzKC7vwsF6kEDPtem5nYxXg3oJ2UNZUAvV5GTPCzO4NEMUQ9vELjV28YbtWmeAFwJejrwbVB18GCK33sGdapTYDzbZymjlBjSMgOUg9XuyRC2FNh0exgvwTG8yygblwww1lsjrSUk4y6vdDr2XZARzIt3OxZXOgPbOiVYgnD+Ad/jaIUqrsG8jQeHOltC+fJQ3o15Y+8I5fMxZ0WeJnUg8OZwfXNU70Asg+KRhjPXZ6Kg8FfYR5/A3O8bVZrMcAr2XRjFYld1zNN3W6g/B/P03dhkJKUa5rkOuBRgtKSkXiibxbYcS30TLJaYB9mPx9KtwOJeawP+ZWH98pezE/YhrNuj+Xdj289jw5rn4YqvYw6gxzFPaxX4MGaxraWV9/oyzBHy23C/F+Zx/jXm1HoX5pu5DeUn6pT6jAxXF3o2djHz8R6qW8rN3d9zyXgT4niVCdvMFgitT1s74R0NuKWOrGwgCz1yiiI3NHBHKzJfEVHkLYpcqchfK+7bRh/yALB359yCYn+elIwMxyadwUadwTBlEnzT3Hw2kOCoVxqsW7aJWm+dymCJpOZibl0ffnMCHMCOrZyKuaLvi+qcBfw1xmQj2OFYsJPVM6Nu82+OJhjRHRPKDwHyjJM3YGfE1mDE9g+0Tmi/nXByOvXGeAofx5h0JZZK9i1gn8B052Bxt5XYoh+MZZGcE/rMx34wGKOGdudiRH4Q8A4wDVgybfQa7Otpvwzz7wt4Poalq63EhMM3MeJX7NhRDEux1MQcDsJOdo+Eeb8ztH0SY5aPYYw5J8yvgn086RAs7gYWtrkbC4kArAjjqWBrdDd2EHkmAqJCeTAlqTu2zBtizYufJitllJ6TD6y3w4QeNpHSR9b8XkYRIg/fqMJRGXKXh8dAJLhpr1Pk5WpJw98HTlT4D0AhuV/I9puAdAKYw9hToo4wpGVqpKShPCTkPmsQBKkLLhOk4egw3RuwUw27EVKLaAWXb8GYZwgjmsNpP72dwxgWa+umddpnECOGazCmfhDTdC/HRvFOjAjzhOXrMCK+CsszHIzwvwxjmhOjsndhH3S6AnNzn9ZhXBdhsaxNGKG+o/D851jq160Yg8UwF1uTBzFtDPAqTJsfF9VbjQmas5mYZDxOS2iBCQMX5ncppiF/QOu7KMPYcahPYEd1Ph3KL8W0+AuxNbwVE1Tvw2JuKa2jT2sw5mtB2DpUhso0qhkDuw6z0+OzKFNifELC0/TBBMZbRZkhMvpoUEGJPq82GbzEI3fR9P3JCtSO3SicAHJVCKTfh+iyyZCYaetJEYSUhpaok4bMTtvfTef2V4KDeWj+KJqAK55Rb8HuWGA5wcJQazFT6gOYyfPvmMn0wCTtZ2Cfx1uDEdZCjIgWYsx7Jyaxv4R9E1Kw4zPxKYGNmMbtxRg9ljuHMTGX8v9hzPdq2s/9dWFHfG7AmHlv7ENDxdzKKqZ5Dg/jWBvq5nO8LMzlI2Eul2PZLfd3GMeRmIYvug9LtKd3jRfm1RNw5pC3n0fLtM/hLkz4rMUOtWZYMsSNoZ9hTIP/DXZi/o9hDm3yOx1L2LxkkNG54/St6qXn6W4yPI2tWIHPFDqYmsoQjqcos5GUGm4qp2Vfoip3eXVeVW5Uk+IfxhZIQe7Twvccc7ANraIoVUpUtQpaxZNggeToO1XTBBaKSNm42xY2LOvH1WVrKtRhRJDDYmzPcB7wj5iEvhvL6Ig9tHk2/kio+xlMSj+ABfs9xjT3YJrpNixg6zHCj08YvBLbE23CiDgOgl+BnfuLP8jzgVDn+5g2nhXKa9h76Qr3D2Gare1QLqZxT8YEzBNY4kGMfwaWDnYmppU+h+2r9qFl5hH6Wo0xRDftq7ye9jDSMtoVwQzaj3P1YMLvj7R/9auEmeu3YPu4QzGGW4tp4y3YO7wT076fCuM6gg6QjiWMzhln7QufZuPifkshmna2myScUApOjnEcDRxdNAifcKCOiZP4KLEAihyCEU8Di+mBLfTvQF/YqZ8Glrk/F8dMTUiChmtF56Z/wgCOhE27beHp/TdTGknNezl5Vw2iU9nYmbITw18J00Y3Ygc3L8b2H0swzfQvGNHGsqsfW8ZxWlkQV2MSOHdKnIsx6xzMVD0ZY/LcTD0GI+QKJty+AVyIMeH+mKY4H2PUG8LzyzCtcCctU3UtLQdLDHeGuodhNLKG9kTz/bA93tWYGf1TjHm/g52euAzbny3FmNNi7LYHBmO6m8LflzFT9vUYU+SwkXYBswFzwHwV02pfwBxOb8E062Ohj4FQ/0uY+TwnzOH8MM4SxqSTWSiUhlM0UTbu3U+5v0TPphlNb+d0wQSv5qfkdSSB8VzI0gBI8CR4NpPyCGV8UBK1cMTVa/ODeLdi9j6YZnhp7px1oigZ40BKg7nU2UuFPlJqwDja/MJWnlqUYf8jrZVxYL8+quNp/39rSssRlB9dgnZxO9UPj+6AHfBcwBTdN0bKKY5dyehjnHspszmkLxX8i0dgJkwVc1EHJoABHF14llBnvmZUcVRxgeF2wA74/wcmaLwdsAN2wHMP/wMt6mkKCJqCmgAAAABJRU5ErkJggg==";
const BRAND_MARK_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACQAAAAkCAYAAADhAJiYAAAHvklEQVR4Xs2Ye7BVZRnGf++39tn7cFcYUgRSQeRWKKUolrcBqRlFTQzNSw6NM4mi5UAJjeZMY0YXxkqZLmZTRJHRTAPGH3SZLM1hJEZx7CBqyAhYMg03uZy991rf07xrrXPisg8i/FHvDLMP5+y1vud9vvd93uf7DECSf/zPw8yoOIqf2hQiRoT80yMF9pDQibGDCnsJNDCaWP43/56nUaZyPXApcLc/W7wBQvc/kWH0J2UgDSqIvjSL58svh/JNOaATjMnA8oMw3HUi7/MkTiQczHPAD4DzgDuBH53IC0+EoUuAPxssAe4ATgM+DKwD2oDbjgfY8QK61OBpCjC+8BbBMGAEMBL4B+Tvvvm9gjoeQFMM/gD80OCzgtcEVYNvApuAMcAZwOaypj/1XkAdM6Cym6YG+L2D0X/BnKmCDY+G4BVggsFYYAPQCcw6VlDHDAgcjBzM9w2bHdGbwoYJgtAssEcFfQ3+BbxkcA7oVBX/d8auKNXkqHFMgATTAqw2WBzRnAj/zLBBJZgbI/wYlAmTK4tgB3DA0PBiddsbUOrK9W4SfCxt//EKWp3AtyswJ8AGg5MTVE2IMwyWAfcC7YY2WaF1vwiob4C1CTwWYHqC+gX0xS7R7Cl6ZKhQYZuewMrexEVNbF7E3lBBv7NwV4b5Yl4fP8mKFUYG+DtElXr9qME9rutARzvRO3Gi6LnQWwJyMAZXJ2iFsEW90Lw62nIAG+YPBHRBhr3oqwQY40PHAdUJPlDGB9gU0XrQPb4FEduaoKFV5B23zLsSmNGKpZ4Yml6BFVXiNzLCfTW0o43Q5wBYAvMN1hj6APC+DLYLG5WgGTWyfGZFGOH1EtAwsFWgflXi8ApxaxNerRHXBfhNCp84HFSLGtJ1BiuBh2vovgraZShpJ9baiFclxIUBLTB4OcBEQ5MMXRfhlwaDEt/onOG8fB8WmpCgC0+iudWQ19fQGrGf0LUU6xwShzM0M8CTQg+BPVBF71RRo4ENaife2EZY5tM+KTqpb4TlAQYIvgfMFiwztMJKpoTNM3RWQC+CzkzhtirZygpxWob1w3gH+B0wrQtVNyCD6wswPGjwFaG9hvZViaekJLcbPF5BC1K4ybC6Qc3g/gBfimi2YQ8IVoDaQM1ARCTbwS4KxA7QNieuiuoOQqapggFguw2eAqaXNZnHXLcQBvMDPAK8CrwcYUiFeKcRHw/EeVW0EGwCsNvQzoDmB/RV0IMQH3JmgF1gfyu2LUNEKsRxhv4YiErIfpuZPqZi/NwEGgq6Cni2G5ChO8o9/7rgCsGoCPMjxIAWt6FNGSzy5XwhoSHRlRB9LaIvUDDqbL9h+aSXT31nK7dzXuYpColFzGKlCZudP6HRwFuCA8C5BzM0FrRGSBFWCRzgn0DTBN4dIyIsS/N8/VU5FWMD3Ar6lohtQpsinJFBVdBHcLWDMmxwBq9nFi83ZCl8MKKNgs9FuDdCw9DbhgY6oK4aclc62Sc3qBPMi7YiWJ1hLmTjyQUvV7ybPbeAvR3RUtCQYot9dORz7X7gdeBkwU5ge2Y5sy7iH00Jz4DmZvBdgzRBu4CzKJI8ostGCToi0ZlyUHURXgCGCzslxTyT4QG7rE6M7rENSwT7jdDLjwsGDszF7zKMQRE9m2HjIuFiob9E+DzYdwyiMxPgdLBS6I8E5Ps6LsJLEVMGfQHvjl0N7EqnEawjhdhAOa0VbKu7xbSwGhLyw8MWoacNbrHifdNTbGWG3S30WOHttS0pxlDx2jJ6Gh0TUlifYXt9GyK6oTPP2hZEWNiJRpHXD1+um9EmMiOObqJ1GG+5czQ0GLTU0BS3Jyma00CLHUzAtlTg/WUjHVUYu0NwThOe807zI08G85qwKC1qY2OGecONyWBm0wJB8v260EeaYI13jcElBrMMbk+xJ9K8CnizLd+m1tGj/fDVIlzUIKyNJI80sEV1GBhhRyRsybBpKeGThaiJpiVEwmYVjuDcSLg1YtdGzD+faBLUILjF7RFMq6I+JApxY9JuAnsI5wme8vrKsMmp2f6Y+2d7RfBzQxMjdhJYb6FrQEsM8wPAUiuM22sZ8eyemDlqDXWFD8o6xr/zUtNcmZ3qrGWwP8O8E6806B1hv0tgYYI0E+xJ99HClnidh1wW4uh3M2fdDBXqe2T4711ncwU1PlOHwRmWC6CwWwSrMuwaQ0PcO6vwOA7m02A/c9kybCNoTOsVjoy8y5yJ5KBz/cFRbpvHAcHUDFsb8yNOLp57BCuFfURwtsGvgRsEvypyTDYY2bgW6x4W7iiLxHNA26gygJRaDsz15ajknh+xtSWpwW0u4q/lxYNv1/JSIDswucK3DP9+lg9eF9cKqZuELkB+s9FJlT5k9Cbrvok4Spwv2fPCPLUKyC8YauWlg5dSh9D4Vmk5EL/38MTbaaOmCpn7gXKxnKE2lP/gnjgl0CvnyAepP1wMmQJ/EUXN2STgmUJpc03y8PVeAH2oVTKFsotBBPorIXFmSpNy8BVOdxS1JBokOU/tQP+y3L3bWmR8McUZv+uq6HmgG0ypZezD2Ffa2tNVYaiq1PI13Dt0cVNEDya/OHdUCJxGxgDqrKfKTkJZ/IfE5eQuIcd/QReDxYWXsx0ZSZMhymjPkwzU8wus1pEn/f90pfcfRolb6/yKsWAAAAAASUVORK5CYII=";

/* =====================================================================
   HEX CRM v4 — HEXAENNEA branding, pricing calculator (quotes, proformas,
   invoices), partial payments, WhatsApp sending with PDF, pop-up reminders,
   call attempts and next follow-up dates
   ===================================================================== */
const DOC_MODS = ["quotes", "proformas", "invoices"];
const NOTES_UP = ["leads", "contacts", "accounts", "deals"];
const docWord = m => m === "invoices" ? "Invoice" : m === "proformas" ? "Proforma" : "Quote";
const pad2 = n => String(n).padStart(2, "0");
const localDT = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const svgUrl = s => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(s);

// ---------- branding
function applyBrand() {
  const b = $(".brand"); if (b && !b.dataset.v4) { b.dataset.v4 = 1; b.innerHTML = `<div class="brandCard"><img src="${BRAND_PNG}" alt="HEXAENNEA Technology & Solutions" class="brandLogo"></div>`; }
  if (!document.querySelector('link[rel="icon"]')) { const l = document.createElement("link"); l.rel = "icon"; l.href = BRAND_MARK_PNG; document.head.appendChild(l); }
}
// the company logo on PDFs falls back to the HEXAENNEA logo (as supplied) until another one is uploaded
const brandLogoSrc = () => S.settings.logo || BRAND_PNG;

// ---------- extra phone numbers + quick date chips inside forms
function form_phonesWire() {
  const form = $("#recForm"); if (!form) return;
  form.addEventListener("click", e => {
    const add = e.target.closest("[data-phadd]");
    if (add) { e.preventDefault(); add.insertAdjacentHTML("beforebegin", `<div class="phRow"><input type="tel" placeholder="+91 98765 43210"><button type="button" class="iconBtn" data-phdel aria-label="Remove number">${ic("x")}</button></div>`); add.previousElementSibling.querySelector("input").focus(); return; }
    const del = e.target.closest("[data-phdel]");
    if (del) { e.preventDefault(); const box = del.closest(".phones"); if (box.querySelectorAll(".phRow").length > 1) del.closest(".phRow").remove(); else del.closest(".phRow").querySelector("input").value = ""; return; }
    const chip = e.target.closest("[data-when]");
    if (chip) { e.preventDefault(); const inp = $("#" + chip.dataset.for); if (inp) { inp.value = whenPreset(chip.dataset.when, $("#f_dueDate")?.value); inp.dispatchEvent(new Event("change", { bubbles: true })); } }
  });
  ["f_reminder", "f_nfd"].forEach(id => { const inp = $("#" + id, form); if (inp) inp.insertAdjacentHTML("afterend", whenChips(id)); });
}
function whenChips(id) {
  const opts = [["15m", "In 15 min"], ["1h", "In 1 hour"], ["eve", "Today 5 PM"], ["tmr", "Tomorrow 10 AM"], ...(id === "f_reminder" ? [["due", "Due date 10 AM"]] : [["3d", "In 3 days"]])];
  return `<div class="whenChips">${opts.map(([k, l]) => `<button type="button" class="chip" data-when="${k}" data-for="${id}">${l}</button>`).join("")}</div>`;
}
function whenPreset(k, due) {
  const d = new Date();
  if (k === "15m") d.setMinutes(d.getMinutes() + 15);
  else if (k === "1h") d.setHours(d.getHours() + 1);
  else if (k === "eve") { d.setHours(17, 0, 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1); }
  else if (k === "tmr") { d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); }
  else if (k === "3d") { d.setDate(d.getDate() + 3); d.setHours(10, 0, 0, 0); }
  else if (k === "due") { if (due) return due + "T10:00"; d.setHours(10, 0, 0, 0); }
  return localDT(d);
}

// ---------- pricing calculator (line items editor for quotes, proformas, invoices)
function renderItemsEditor() {
  const box = $("#itemsBox"); if (!box) return;
  const ms = modalState; const items = ms.items;
  const prodOpts = (cur, custom) => `<option value="">— Choose product —</option><option value="__custom" ${custom ? "selected" : ""}>✎ Custom item (type a name)</option>` + S.data.products.filter(p => p.active !== false || p.id === cur).map(p => `<option value="${p.id}" ${p.id === cur ? "selected" : ""}>${esc(p.name)} · ${esc(money(p.unitPrice))}</option>`).join("");
  const dSel = (v, attrs) => `<select class="dt" ${attrs}><option value="%" ${v === "%" ? "selected" : ""}>%</option><option value="amt" ${v !== "%" ? "selected" : ""}>₹</option></select>`;
  box.innerHTML = `<div class="calcHead">${ic("calc")}<b>Items & pricing calculator</b><span class="muted">Pick products or type custom items · discount per line in % or ₹ · overall discount before GST</span></div>
    <div class="tblWrap"><table class="items calc"><thead><tr><th>Item</th><th class="r" style="width:74px">Qty</th><th class="r" style="width:118px">Rate (₹)</th><th class="r" style="width:150px">Discount</th><th class="r" style="width:120px">Amount</th><th style="width:34px"></th></tr></thead><tbody>
    ${items.map((it, i) => {
    const custom = !it.productId && it.name != null; return `<tr><td><select data-it="${i}" data-f="productId">${prodOpts(it.productId, custom)}</select>${custom ? `<input data-it="${i}" data-f="name" class="cname" placeholder="Item name, e.g. Installation charges" value="${esc(it.name || "")}">` : ""}<input data-it="${i}" data-f="note" class="cname inote" placeholder="Description on invoice (optional), e.g. Validity: 1 Year" value="${esc(it.note || "")}"></td>
      <td><input type="number" min="0" step="any" class="r" data-it="${i}" data-f="qty" value="${esc(it.qty)}"></td>
      <td><input type="number" step="any" class="r" data-it="${i}" data-f="price" value="${esc(it.price)}"></td>
      <td><div class="dwrap"><input type="number" min="0" step="any" class="r" data-it="${i}" data-f="discount" value="${esc(it.discount || 0)}">${dSel(it.discType, `data-it="${i}" data-f="discType"`)}</div></td>
      <td class="r"><b id="amt${i}"></b><div class="muted" id="unit${i}" style="font-size:11px"></div></td>
      <td><button type="button" class="iconBtn" data-itdel="${i}" aria-label="Remove line">${ic("trash")}</button></td></tr>`;
  }).join("") || `<tr><td colspan="6" class="muted" style="padding:14px">No items yet — add a product or a custom item.</td></tr>`}
    </tbody></table></div>
    <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button type="button" class="btn sm" id="addLine">${ic("plus")}Add product</button><button type="button" class="btn sm" id="addCustom">${ic("plus")}Add custom item</button></div>
    <div class="calcGrid">
      <div class="calcBox"><div class="lab">Adjust the price</div>
        <div class="crow"><span>Overall discount</span><div class="dwrap"><input type="number" min="0" step="any" class="r" id="tDisc" value="${esc(ms.discount ?? 0)}">${dSel(ms.discType ?? "%", `id="tDiscT"`)}</div></div>
        <div class="crow"><label class="gstChk" for="tGstOn"><input type="checkbox" id="tGstOn" ${ms.noGst ? "" : "checked"}><span>Apply GST</span></label></div>
        <div class="crow" id="tTaxRow" ${ms.noGst ? "hidden" : ""}><span>GST (%)</span><select id="tTax">${[0, 5, 12, 18, 28].map(x => `<option ${Number(ms.taxPct ?? 18) === x ? "selected" : ""}>${x}</option>`).join("")}${![0, 5, 12, 18, 28].includes(Number(ms.taxPct ?? 18)) ? `<option selected>${esc(ms.taxPct)}</option>` : ""}</select></div>
        <div class="crow target"><span>Customer's final price${ms.noGst ? "" : " (incl. GST)"}</span><div class="dwrap"><input type="number" min="0" step="any" class="r" id="tTarget" placeholder="₹${ms.noGst ? "" : " incl. GST"}"><button type="button" class="btn sm" id="tApply">Apply</button></div></div>
        <div class="hint" id="tHint" style="margin:2px 0 0">Type the all-in price the customer agreed to — the overall discount is worked out for you.</div>
      </div>
      <div class="totals calcTot"><div id="tLines" class="tLines"></div>
        <div><span>Discount</span><span id="tDiscA"></span></div><div id="tTaxableRow" ${ms.noGst ? "hidden" : ""}><span>Taxable value</span><span id="tTaxable"></span></div><div id="tGstRow" ${ms.noGst ? "hidden" : ""}><span>GST</span><span id="tGst"></span></div><div id="tAdjRow"><span>Adjustment</span><span id="tAdjA"></span></div>
        <div class="gt"><span>Grand total</span><span id="tGt"></span></div><div class="save" id="tSave"></div></div>
    </div>`;
  const recalc = () => {
    items.forEach((it, i) => { const c = $("#amt" + i); if (c) { c.textContent = money(lineAmt(it)); const q = Number(it.qty) || 0; $("#unit" + i).textContent = q > 1 && lineDisc(it) ? `${money(lineAmt(it) / q)} / unit` : ""; } });
    const t = lineTotals({ items, taxPct: ms.taxPct ?? 18, noGst: ms.noGst, adjustment: ms.adjustment, discount: ms.discount, discType: ms.discType });
    // one row per product (qty x rate), then a single discount = line discounts + overall discount
    $("#tLines").innerHTML = items.length ? items.map((it, i) => { const nm = (it.productId ? itemName(it) : (it.name || "").trim()) || `Item ${i + 1}`; const q = Number(it.qty) || 0; return `<div><span>${esc(nm)}${q !== 1 ? ` <span class="muted">× ${num(q)}</span>` : ""}</span><span>${money(lineGross(it))}</span></div>`; }).join("") : `<div class="muted"><span>No items yet</span><span>${money(0)}</span></div>`;
    $("#tDiscA").textContent = "− " + money(r2(t.gross - t.sub + t.disc)); $("#tTaxable").textContent = money(t.taxable); $("#tGst").textContent = money(t.tax);
    $("#tAdjA").textContent = money(t.adj); $("#tAdjRow").hidden = !t.adj; $("#tGt").textContent = money(t.total);
    $("#tSave").innerHTML = t.saved > 0 && t.gross > 0 ? `🎉 Customer saves <b>${money(t.saved)}</b> (${(t.saved / t.gross * 100).toFixed(1)}% off list)` : "";
  };
  if (ms.taxPct == null) ms.taxPct = 18;
  recalc();
  box.oninput = e => {
    const el = e.target;
    if (el.id === "tDisc") ms.discount = Number(el.value) || 0;
    else if (el.dataset.it != null && el.dataset.f === "name") items[+el.dataset.it].name = el.value;
    else if (el.dataset.it != null && el.dataset.f === "note") { items[+el.dataset.it].note = el.value; return; }
    else if (el.dataset.it != null && !["productId", "discType"].includes(el.dataset.f)) items[+el.dataset.it][el.dataset.f] = Number(el.value) || 0;
    else return;
    recalc();
  };
  box.onchange = e => {
    const el = e.target;
    if (el.dataset.f === "productId") {
      const it = items[+el.dataset.it];
      if (el.value === "__custom") { it.productId = ""; it.name = it.name || ""; renderItemsEditor(); box.querySelector(`[data-it="${el.dataset.it}"][data-f="name"]`)?.focus(); return; }
      it.productId = el.value; delete it.name; const p = byId("products", el.value); if (p) { it.price = p.unitPrice; if (p.taxPct != null && !items.some((x, j) => x.productId && j !== +el.dataset.it)) ms.taxPct = Number(p.taxPct); }
      renderItemsEditor(); return;
    }
    if (el.dataset.f === "discType") { items[+el.dataset.it].discType = el.value === "%" ? "%" : "amt"; recalc(); }
    if (el.id === "tDiscT") { ms.discType = el.value === "%" ? "%" : "amt"; recalc(); }
    if (el.id === "tTax") { ms.taxPct = Number(el.value) || 0; recalc(); }
    if (el.id === "tGstOn") { ms.noGst = !el.checked; renderItemsEditor(); }
  };
  box.onclick = e => {
    if (e.target.closest("#addLine")) { items.push({ productId: "", qty: 1, price: 0, discount: 0, discType: "%" }); renderItemsEditor(); return; }
    if (e.target.closest("#addCustom")) { items.push({ productId: "", name: "", qty: 1, price: 0, discount: 0, discType: "%" }); renderItemsEditor(); box.querySelector(`[data-it="${items.length - 1}"][data-f="name"]`)?.focus(); return; }
    if (e.target.closest("#tApply")) {
      const target = Number($("#tTarget").value); if (!(target > 0)) { toast("Type the final price first", true); return; }
      const t = lineTotals({ items, taxPct: ms.taxPct, noGst: ms.noGst, adjustment: 0, discount: 0 });
      const taxable = target / (1 + (ms.noGst ? 0 : Number(ms.taxPct) || 0) / 100);
      const disc = Math.round((t.sub - taxable) * 100) / 100;
      if (disc < 0) { toast(`That's above the list total (${money(t.total)}) — lower the price or raise a rate`, true); return; }
      ms.discType = "amt"; ms.discount = disc; ms.adjustment = 0;
      renderItemsEditor(); toast(`Overall discount ${money(disc)} → ${money(lineTotals({ items, taxPct: ms.taxPct, noGst: ms.noGst, discount: disc, discType: "amt" }).total)}`);
      return;
    }
    const d = e.target.closest("[data-itdel]"); if (d) { items.splice(+d.dataset.itdel, 1); renderItemsEditor(); }
  };
}

// ---------- items + totals on the record page
function renderItemsView(m, r) {
  const t = lineTotals(r); const g = gstSplit(r); const isInv = m === "invoices";
  const rows = (r.items || []).map((it, i) => {
    const p = byId("products", it.productId); const d = lineDisc(it);
    return `<tr><td>${i + 1}</td><td>${p ? (canOpen("products") ? `<a data-open="products:${p.id}">${esc(p.name)}</a>` : esc(p.name)) : esc(itemName(it))}</td><td class="r">${num(it.qty)}</td><td class="r">${money(it.price)}</td><td class="r">${d ? `${money(d)}${it.discType === "%" ? ` <span class="muted">(${num(it.discount)}%)</span>` : ""}` : "—"}</td><td class="r"><b>${money(lineAmt(it))}</b></td></tr>`;
  }).join("");
  const tax = g.intra ? `<div><span>CGST (${g.rate / 2}%)</span><span>${money(g.cgst)}</span></div><div><span>SGST (${g.rate / 2}%)</span><span>${money(g.sgst)}</span></div>` : `<div><span>IGST (${g.rate}%)</span><span>${money(g.igst)}</span></div>`;
  const paid = paidOf(r);
  const title = (MODULES[m].fields.find(f => f.t === "items") || {}).l || "Items";
  return `<div class="card sec"><div class="cardH"><h3>${esc(title)}</h3><span class="muted" style="font-size:12px">${r.noGst ? "Without GST" : g.intra ? "Same-state supply · CGST + SGST" : `Inter-state supply to ${esc(g.place)} · IGST`}</span><span class="sp"></span><button class="btn sm" data-act="edit" data-m="${m}" data-id="${r.id}">${ic("calc")}Edit items & pricing</button></div><div class="cardB">
    <table class="items"><thead><tr><th>#</th><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Discount</th><th class="r">Amount</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="muted">No items</td></tr>`}</tbody></table>
    <div style="display:flex;gap:20px;align-items:flex-end;flex-wrap:wrap"><div class="hint" style="flex:1;min-width:220px"><b style="color:var(--ink2)">Amount in words:</b><br>${esc(amountInWords(t.total))}${t.saved > 0 ? `<div style="margin-top:8px;color:var(--ok)">Customer saves ${money(t.saved)} on list price</div>` : ""}</div>
    <div class="totals"><div class="tLines">${(r.items || []).map((it, i) => { const q = Number(it.qty) || 0; return `<div><span>${esc(itemName(it) || `Item ${i + 1}`)}${q !== 1 ? ` <span class="muted">× ${num(q)}</span>` : ""}</span><span>${money(lineGross(it))}</span></div>`; }).join("")}</div>${t.gross - t.taxable > 0.004 ? `<div style="color:var(--ok)"><span>Discount</span><span>− ${money(r2(t.gross - t.taxable))}</span></div>` : ""}${r.noGst ? "" : `<div><span>Taxable value</span><span>${money(t.taxable)}</span></div>${tax}`}${t.adj ? `<div><span>Adjustment</span><span>${money(t.adj)}</span></div>` : ""}<div class="gt"><span>Grand total</span><span>${money(t.total)}</span></div>
    ${isInv ? `${paid ? `<div style="color:var(--ok)"><span>Received</span><span>− ${money(paid)}</span></div>` : ""}<div class="bal"><span>Balance due</span><span>${money(Math.max(0, balanceOf(r)))}</span></div>` : ""}</div></div>
    ${isInv && paid > 0 && balanceOf(r) > 0.5 ? payBar(r) : ""}</div></div>`;
}
function payBar(r) {
  const total = lineTotals(r).total, paid = paidOf(r); const pct = total > 0 ? Math.min(100, paid / total * 100) : 0;
  return `<div class="payBar"><div class="pbT"><b>${pct.toFixed(0)}% received</b><span class="muted">${money(paid)} of ${money(total)} · ${money(Math.max(0, balanceOf(r)))} pending</span></div><div class="pbTrack"><span style="width:${pct}%"></span></div></div>`;
}

// ---------- record a full or partial payment
function recordPayment(id) {
  const r = byId("invoices", id); if (!r || !guard()) return;
  if (!canCreateSub("invoices.payments") && !canEditSub("invoices.payments")) { toast("You don't have permission to record payments.", true); return; }
  const total = lineTotals(r).total, paid = paidOf(r), bal = Math.max(0, balanceOf(r));
  openModal(`<div class="mh"><h2>${ic("rupee")} Receive payment · ${esc(r.number)}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px">
      <div class="payStat"><div><span>Invoice total</span><b>${money(total)}</b></div><div><span>Received so far</span><b style="color:var(--ok)">${money(paid)}</b></div><div><span>Balance due</span><b style="color:var(--pri)">${money(bal)}</b></div></div>
      <div class="paySeg" id="pyKind"><button type="button" class="on" data-v="full">Full payment<small>${money(bal)}</small></button><button type="button" data-v="part">Partial payment<small>part of the balance</small></button></div>
      <div class="fg">
        <div class="fi"><label>Amount received (₹) <span class="req">*</span></label><input id="pyAmt" type="number" min="0" step="any" value="${bal}"></div>
        <div class="fi"><label>Payment date</label><input id="pyDate" type="date" value="${todayStr()}"></div>
        <div class="fi"><label>Mode</label><select id="pyMode">${PAY_MODES.map(x => `<option>${x}</option>`).join("")}</select></div>
        <div class="fi"><label>Reference / UTR no.</label><input id="pyRef" placeholder="e.g. UPI ref or cheque no."></div>
        <div class="fi w"><div class="pyAfter" id="pyAfter"></div></div>
        <div class="fi w"><label class="chk" style="font-weight:400"><input type="checkbox" id="pyThanks" checked> Send a WhatsApp “payment received” message after saving</label></div>
      </div></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="pySave">Save payment</button></div>`, "sm");
  const after = () => {
    const a = Number($("#pyAmt").value) || 0; const left = Math.max(0, Math.round((bal - a) * 100) / 100);
    $("#pyAfter").innerHTML = a <= 0 ? "" : a >= bal - 0.5 ? `✅ This clears the invoice — it will be marked <b>Paid</b>.${a > bal + 0.5 ? ` <span style="color:var(--warn)">(${money(a - bal)} more than the balance)</span>` : ""}` : `🟡 Marked <b>Partially Paid</b> — <b>${money(left)}</b> will still be due.`;
    $$("#pyKind button").forEach(b => b.classList.toggle("on", (b.dataset.v === "full") === (a >= bal - 0.5)));
  };
  after();
  $("#pyKind").onclick = e => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.v === "full") $("#pyAmt").value = bal; else { $("#pyAmt").value = ""; } $("#pyAmt").focus(); after(); if (b.dataset.v === "part") $$("#pyKind button").forEach(x => x.classList.toggle("on", x === b)); };
  $("#pyAmt").oninput = after;
  $("#pySave").onclick = () => {
    const amt = Number($("#pyAmt").value);
    if (!(amt > 0)) { toast("Enter the amount received", true); $("#pyAmt").focus(); return; }
    const rec = clone(byId("invoices", id)); rec.payments = [...(rec.payments || []), { amount: amt, date: $("#pyDate").value || todayStr(), mode: $("#pyMode").value, ref: $("#pyRef").value.trim(), by: S.me, at: nowStr() }];
    const fullyPaid = balanceOf(rec) <= 0.5;
    rec.status = fullyPaid ? "Paid" : "Partially Paid";
    rec.timeline = [...(rec.timeline || []), tlEntry(`${fullyPaid ? "Payment" : "Part payment"} of ${money(amt)} received (${$("#pyMode").value})${fullyPaid ? "" : ` — ${money(balanceOf(rec))} still due`}`)];
    saveRecord("invoices", rec, false, { force: true, skipPerm: true });
    const thanks = $("#pyThanks").checked;
    closeModal(); toast(fullyPaid ? "Payment saved — invoice fully paid ✓" : `Part payment saved — ${money(balanceOf(rec))} still due`);
    if (thanks) setTimeout(() => { openWhatsApp("invoices", id); const opt = [...$("#waTpl").options].find(o => /payment received/i.test(o.textContent)); if (opt) { $("#waTpl").value = opt.value; $("#waTpl").dispatchEvent(new Event("change")); } }, 150);
  };
}

// ---------- WhatsApp with the PDF
async function sharePdfFile(m, id) {
  const r = byId(m, id); const bytes = await buildDocPdf(m, r);
  return new File([bytes], docFileName(m, r), { type: "application/pdf" });
}
function waDoc(m, id) { openWhatsApp(m, id, { pdf: true }); }
async function waDocWire(m, id) {
  // called by openWhatsApp in PDF mode, after the modal is open
  const r = byId(m, id); const status = $("#waPdfStat"); if (!status) return;
  let file = null;
  try { file = await sharePdfFile(m, id); } catch (e) { console.warn(e); status.innerHTML = `<span style="color:var(--bad)">Couldn't build the PDF.</span>`; return; }
  status.innerHTML = `${ic("file")}<b>${esc(file.name)}</b><span class="muted">${fmtSize(file.size)}</span>`;
  // self-hosted: put a 30-day download link for the PDF into the message
  if (window.HEX_SHARE_PDF) {
    try { const url = await window.HEX_SHARE_PDF(file); if (url && $("#waText") && !$("#waText").value.includes(url)) { $("#waText").value += `\n\n📄 ${docWord(m)} PDF: ${url}`; $("#waText").dispatchEvent(new Event("input")); status.innerHTML += `<span class="pill green">link added to message</span>`; } } catch (e) { console.warn(e); }
  }
  const canShare = (() => { try { return !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { return false; } })();
  const sh = $("#waShare");
  if (sh) {
    sh.hidden = !canShare;
    sh.onclick = async () => {
      try { await navigator.share({ files: [file], text: $("#waText").value, title: file.name }); ACT_LOG_WA(m, id, "PDF shared"); closeModal(); }
      catch (e) { if (e && e.name === "AbortError") return; toast("Sharing isn't allowed here — use Open WhatsApp; the PDF downloads so you can attach it", true); sh.hidden = true; }
    };
  }
}
function ACT_LOG_WA(m, id, how) { logMessage(m, id, `💬 WhatsApp ${how} · ${docWord(m)} ${byId(m, id)?.number || ""}`); markDocSent(m, byId(m, id)); }

// ---------- call attempts + next follow-up
function bumpAttempt(m, id, k) {
  const r = byId(m, id); if (!r || !guard()) return;
  if (!canEdit(m, r)) { toast("You don't have permission to edit this record.", true); return; }
  const n = (Number(r[k]) || 0) + 1;
  const rec = { ...clone(r), [k]: n, lastAttempt: nowStr() };
  if (m === "leads" && (!r.leadStatus || r.leadStatus === "Not Contacted")) rec.leadStatus = "Prospecting";
  rec.timeline = [...(r.timeline || []), tlEntry(`Call attempt #${n} logged`)];
  saveRecord(m, rec, false);
  openModal(`<div class="mh"><h2>📞 Call attempt #${n} logged</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px"><div class="fg">
      <div class="fi w"><label>How did it go?</label><select id="caOut"><option>No answer</option><option>Busy / call back later</option><option>Switched off / not reachable</option><option>Spoke — interested</option><option>Spoke — not interested</option><option>Wrong number</option></select></div>
      <div class="fi w"><label>Next follow-up (NFD) — you'll get a pop-up reminder</label><input type="datetime-local" id="caNfd" value="${esc(String(r.nfd && r.nfd > localDT(new Date()) ? r.nfd : whenPreset("tmr")).slice(0, 16))}">${whenChips("caNfd").replace(/data-for="caNfd"/g, 'data-for="caNfd" data-ca="1"')}</div>
      <div class="fi w"><label>Note (optional)</label><textarea id="caNote" placeholder="Anything to remember for the next call"></textarea></div>
    </div></div>
    <div class="mf"><button class="btn" data-act="closeModal">Skip</button><button class="btn pri" id="caSave">Save follow-up</button></div>`, "sm");
  $(".modal").addEventListener("click", e => { const c = e.target.closest("[data-ca]"); if (c) { e.preventDefault(); $("#caNfd").value = whenPreset(c.dataset.when); } });
  $("#caSave").onclick = () => {
    const cur = clone(byId(m, id)); const out = $("#caOut").value; const note = $("#caNote").value.trim();
    cur.nfd = $("#caNfd").value || cur.nfd;
    if (m === "leads" && /interested$/.test(out) && !/not/.test(out) && ["Not Contacted", "Prospecting"].includes(cur.leadStatus)) cur.leadStatus = "Engaged";
    if (m === "leads" && /not interested/.test(out)) { cur.leadStatus = "Closed Lost"; if (!String(cur.lostReason || "").trim()) cur.lostReason = "Not interested" + (note ? ` — ${note}` : ""); }
    saveRecord(m, cur, false);
    Store.put("notes", { id: uid("not"), module: m, recordId: id, kind: "call", text: `📞 Call attempt #${n}: ${out}${note ? ` — ${note}` : ""}${cur.nfd ? `\nNext follow-up: ${fmtDT(cur.nfd)}` : ""}`, by: S.me, at: nowStr() });
    closeModal(); toast(cur.nfd ? `Follow-up set for ${fmtDT(cur.nfd)}` : "Saved");
  };
}

// ---------- proformas
function newProforma(leadId) {
  const L = byId("leads", leadId); if (!L) return;
  const P = byId("products", L.productId); const qty = Number(L.devices) || 1;
  const items = P ? [{ productId: P.id, qty, price: P.unitPrice, discount: 0, discType: "%" }] : L.devices ? [{ productId: "", name: "GPS tracking device", qty, price: 0, discount: 0, discType: "%" }] : [];
  openForm("proformas", null, { leadId, subject: `Proforma for ${L.company || MODULES.leads.title(L)}${P ? ` – ${P.name}` : ""}`, items, taxPct: P && P.taxPct != null ? Number(P.taxPct) : 18 });
}
function proformaToInvoice(id) {
  const p = byId("proformas", id); if (!p || !guard()) return;
  if (!p.accountId) { toast("Convert the lead into an account first — invoices need an account", true); return; }
  openForm("invoices", null, { subject: p.subject, proformaId: p.id, dealId: p.dealId, accountId: p.accountId, contactId: p.contactId, items: clone(p.items || []), taxPct: p.taxPct, noGst: !!p.noGst, adjustment: p.adjustment, discount: p.discount, discType: p.discType, terms: S.settings.invoiceTerms || "", owner: p.owner, __afterSave: "proforma:" + p.id });
}

// ---------- pop-up reminders (tasks, lead follow-ups, meetings)
const REM_STORE = "hex.rem.v1";
function remState() { try { return JSON.parse(localStorage.getItem(REM_STORE) || "{}"); } catch (e) { return S._rem || (S._rem = {}); } }
function remSave(st) { try { localStorage.setItem(REM_STORE, JSON.stringify(st)); } catch (e) { S._rem = st; } }
function dueReminders() {
  if (S.mode === "loading") return [];
  const now = Date.now(); const st = remState(); const out = [];
  const add = (m, r, when, kind) => {
    const t = Date.parse(when); if (!t || t > now || now - t > 3 * 864e5) return;
    const key = `${m}:${r.id}:${when}`; const s = st[key];
    if (s === "done" || (typeof s === "number" && s > now)) return;
    out.push({ key, m, r, when, kind });
  };
  S.data.tasks.forEach(r => { if (r.owner === S.me && r.status !== "Completed" && r.reminder) add("tasks", r, String(r.reminder).slice(0, 16), "Task reminder"); });
  S.data.leads.forEach(r => { if (r.owner === S.me && r.nfd && !LEAD_DONE.includes(r.leadStatus)) add("leads", r, String(r.nfd).slice(0, 16), "Lead follow-up"); });
  S.data.meetings.forEach(r => { if (r.owner === S.me && r.start) { const st0 = Date.parse(String(r.start).slice(0, 16)); if (st0 && now < st0 + 15 * 60000) add("meetings", r, localDT(new Date(st0 - 10 * 60000)), "Meeting in 10 minutes"); } });
  return out.sort((a, b) => a.when.localeCompare(b.when));
}
let _remShown = new Set();
function checkReminders() {
  const list = dueReminders();
  updateNotifBadge();
  let stack = $("#remStack"); if (!stack) { stack = document.createElement("div"); stack.id = "remStack"; stack.setAttribute("aria-live", "polite"); document.body.appendChild(stack); }
  const keys = new Set(list.map(x => x.key));
  $$(".remCard", stack).forEach(c => { if (!keys.has(c.dataset.key)) c.remove(); });
  let fresh = 0;
  list.slice(0, 4).forEach(x => {
    if (stack.querySelector(`[data-key="${CSS.escape(x.key)}"]`)) return;
    const M = MODULES[x.m]; const sub = x.m === "leads" ? [x.r.company, x.r.phone || x.r.mobile].filter(Boolean).join(" · ") : relatedLabel(x.r);
    stack.insertAdjacentHTML("beforeend", `<div class="remCard" data-key="${esc(x.key)}" role="alert"><div class="remH">${ic("bell")}<b>${esc(x.kind)}</b><span class="muted">${esc(fmtDT(x.when))}</span><button class="iconBtn" data-rem="dismiss" aria-label="Dismiss">${ic("x")}</button></div>
      <div class="remT">${esc(M.title(x.r))}</div>${sub ? `<div class="muted remS">${esc(sub)}</div>` : ""}
      <div class="remA"><button class="btn sm pri" data-rem="open">Open</button>${x.m === "tasks" ? `<button class="btn sm" data-rem="done">${ic("check")}Done</button>` : ""}${x.m === "leads" ? `<button class="btn sm" data-rem="call">${ic("phonePlus")}Log call</button>` : ""}<button class="btn sm ghost" data-rem="snooze">Snooze ▾</button></div></div>`);
    if (!_remShown.has(x.key)) { _remShown.add(x.key); fresh++; notifyOS(x); }
  });
  if (fresh) chime();
  stack.hidden = !stack.children.length;
}
function remAct(card, act, btn) {
  const key = card.dataset.key; const [m, id] = key.split(":"); const st = remState();
  const close = () => { card.remove(); };
  if (act === "dismiss") { st[key] = "done"; remSave(st); close(); return; }
  if (act === "open") { st[key] = Date.now() + 5 * 60000; remSave(st); close(); openRecord(m, id); return; }
  if (act === "done") { st[key] = "done"; remSave(st); close(); setField("tasks", id, "status", "Completed"); return; }
  if (act === "call") { st[key] = "done"; remSave(st); close(); bumpAttempt("leads", id, "callAttempts"); return; }
  if (act === "snooze") {
    showMenu(btn, [["5 minutes", 5], ["10 minutes", 10], ["30 minutes", 30], ["1 hour", 60], ["Tomorrow 10 AM", -1]].map(([l, n]) => ({
      label: l, fn: () => {
      let t = Date.now() + n * 60000; if (n < 0) { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); t = d.getTime(); }
      const s2 = remState(); s2[key] = t; remSave(s2); _remShown.delete(key); close(); toast(`Snoozed until ${fmtDT(localDT(new Date(t)))}`);
      }
    })));
  }
}
let _actx = null;
function chime() {
  try {
    _actx = _actx || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = _actx.currentTime;
    [[880, 0], [1320, 0.16]].forEach(([f, d]) => { const o = _actx.createOscillator(), g = _actx.createGain(); o.type = "sine"; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.18, t0 + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.35); o.connect(g).connect(_actx.destination); o.start(t0 + d); o.stop(t0 + d + 0.4); });
  } catch (e) { }
}
function notifyOS(x) {
  try { if (window.Notification && Notification.permission === "granted" && document.hidden) new Notification("HEX CRM · " + x.kind, { body: MODULES[x.m].title(x.r), icon: BRAND_MARK_PNG }); } catch (e) { }
}
function askNotify() { try { if (window.Notification && Notification.permission === "default") Notification.requestPermission().catch(() => { }); } catch (e) { } }
document.addEventListener("click", e => {
  const b = e.target.closest("[data-rem]"); if (!b) return;
  const card = b.closest(".remCard"); if (card) remAct(card, b.dataset.rem, b);
});
setInterval(() => {
  if (S.mode !== "loading") {
    checkReminders();
    if (S.detail && $("#rel-notes") && !document.activeElement?.closest?.("#rel-notes, .leadEdit, .ov")) scheduleRender(); // keep note edit buttons current, not while typing
  }
}, 15000);

// ---------- call-linked 24h note editing + header notifications
const CALL_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
const CALL_DIAL_STORE = "hex.callDial.v1";
const NOTIF_SEEN_STORE = "hex.notifSeen.v1";

function parseLocalTs(s) {
  if (!s) return NaN;
  const t = Date.parse(String(s).trim().replace(" ", "T"));
  return Number.isFinite(t) ? t : NaN;
}
function readCallDials() { try { return JSON.parse(localStorage.getItem(CALL_DIAL_STORE) || "{}"); } catch (e) { return S._callDials || {}; } }
function markCallDial(m, id) {
  const next = readCallDials();
  next[`${m}:${id}`] = Date.now();
  S._callDials = next;
  try { localStorage.setItem(CALL_DIAL_STORE, JSON.stringify(next)); } catch (e) { }
}
const isCallNote = n => !!n && (n.kind === "call" || /^📞\s*Call attempt/i.test(String(n.text || "")));
const isAuditAttachmentNote = n => !!n && (n.kind === "attachment" || /^📄\s*PDF attached:/i.test(String(n.text || "")));

function lastRecordCallMs(pm, rec) {
  if (!pm || !rec) return NaN;
  const candidates = [];
  const pushTs = v => { const t = typeof v === "number" ? v : parseLocalTs(v); if (Number.isFinite(t)) candidates.push(t); };
  if (pm === "calls") pushTs(rec.callStart || rec.createdAt);
  if (rec.lastAttempt) pushTs(rec.lastAttempt);
  for (const c of S.data.calls || []) {
    if (c.relatedModule === pm && c.relatedId === rec.id) pushTs(c.callStart || c.createdAt);
  }
  for (const n of S.data.notes || []) {
    if (n.module === pm && n.recordId === rec.id && isCallNote(n)) pushTs(n.at);
  }
  const dialAt = readCallDials()[`${pm}:${rec.id}`];
  if (Number.isFinite(dialAt)) candidates.push(dialAt);
  const now = Date.now();
  const valid = candidates.filter(t => t <= now + 5 * 60000);
  return valid.length ? Math.max(...valid) : NaN;
}

function canEditCallNote(pm, rec, n) {
  if (!pm || !rec || !n || S.readOnly || !canEdit(pm, rec)) return false;
  if (isAuditAttachmentNote(n)) return false;
  const now = Date.now();
  const noteAt = parseLocalTs(n.at);
  if (!Number.isFinite(noteAt) || noteAt > now + 5 * 60000) return false;
  if (now - noteAt > CALL_EDIT_WINDOW_MS) return false;
  if (pm === "calls" || isCallNote(n)) return true;
  const callAt = lastRecordCallMs(pm, rec);
  if (!Number.isFinite(callAt)) return false;
  return now - callAt <= CALL_EDIT_WINDOW_MS && Math.abs(noteAt - callAt) <= CALL_EDIT_WINDOW_MS;
}

function noteEditDisabledReason(pm, rec, n) {
  if (S.readOnly || !canEdit(pm, rec)) return "You don't have permission to edit notes on this record";
  if (isAuditAttachmentNote(n)) return "Attachment logs cannot be edited";
  const now = Date.now();
  const noteAt = parseLocalTs(n.at);
  if (Number.isFinite(noteAt) && now - noteAt > CALL_EDIT_WINDOW_MS) return "Edit disabled — 24-hour edit window has expired";
  const callAt = lastRecordCallMs(pm, rec);
  if (!Number.isFinite(callAt) || now - callAt > CALL_EDIT_WINDOW_MS) return "Edit enables only when making a call for this record (24h window)";
  return "Edit disabled — 24-hour call window expired";
}

function openEditNoteModal(noteId) {
  const n = byId("notes", noteId);
  const pm = n?.module;
  const rec = pm ? byId(pm, n.recordId) : null;
  if (!n || !rec || !guard()) return;
  if (!canEditCallNote(pm, rec, n)) { toast(noteEditDisabledReason(pm, rec, n), true); return; }
  const leftMs = Math.max(0, CALL_EDIT_WINDOW_MS - (Date.now() - parseLocalTs(n.at)));
  const hrs = Math.floor(leftMs / 3600000), mins = Math.floor((leftMs % 3600000) / 60000);
  const leftLabel = hrs > 0 ? `${hrs}h ${mins}m left` : `${Math.max(1, mins)}m left`;
  openModal(`<div class="mh"><h2>Edit note</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px">
      <p class="hint" style="margin:0 0 10px">Call-linked note edit window: <b>${esc(leftLabel)}</b> (disables 24 hours after the call).</p>
      <div class="fg"><div class="fi w"><label>Note</label><textarea id="enText" rows="5">${esc(n.text || "")}</textarea></div></div>
    </div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="enSave">Save changes</button></div>`, "sm");
  $("#enSave").onclick = () => {
    const latest = byId("notes", noteId);
    const curRec = latest?.module ? byId(latest.module, latest.recordId) : null;
    if (!latest || !curRec || !canEditCallNote(latest.module, curRec, latest)) {
      closeModal();
      toast("Edit window expired (24 hours after call).", true);
      scheduleRender();
      return;
    }
    const nextText = $("#enText").value.trim();
    if (!nextText) { $("#enText").focus(); toast("Note text cannot be empty", true); return; }
    Store.put("notes", { ...clone(latest), text: nextText, editedAt: nowStr(), editedBy: S.me });
    closeModal();
    toast("Note updated");
  };
}

function notifSeenState() { try { return JSON.parse(localStorage.getItem(NOTIF_SEEN_STORE) || "{}"); } catch (e) { return S._notifSeen || {}; } }
function saveNotifSeen(st) { S._notifSeen = st; try { localStorage.setItem(NOTIF_SEEN_STORE, JSON.stringify(st)); } catch (e) { } }

function collectNotifications() {
  if (S.mode === "loading") return [];
  const items = []; const seenIds = new Set(); const today = todayStr(); const rem = remState(); const seen = notifSeenState();
  for (const x of dueReminders()) {
    const uidKey = `${x.m}:${x.r.id}:${x.when}`;
    seenIds.add(`${x.m}:${x.r.id}`);
    const sub = x.m === "leads" ? [x.r.company, x.r.phone || x.r.mobile].filter(Boolean).join(" · ") : relatedLabel(x.r);
    items.push({ key: uidKey, m: x.m, id: x.r.id, kind: x.kind, title: MODULES[x.m].title(x.r), sub, when: x.when, due: true, unread: !seen[uidKey] });
  }
  for (const t of S.data.tasks || []) {
    if (t.owner === S.me && t.status !== "Completed" && String(t.dueDate || "").slice(0, 10) === today && !seenIds.has(`tasks:${t.id}`)) {
      const k = `tasks:${t.id}:${t.dueDate}`;
      if (rem[k] === "done") continue;
      seenIds.add(`tasks:${t.id}`);
      items.push({ key: k, m: "tasks", id: t.id, kind: "Task due today", title: MODULES.tasks.title(t), sub: relatedLabel(t), when: t.dueDate, due: false, unread: !seen[k] });
    }
  }
  for (const l of S.data.leads || []) {
    if (l.owner !== S.me || LEAD_DONE.includes(l.leadStatus) || seenIds.has(`leads:${l.id}`)) continue;
    if (String(l.nfd || "").slice(0, 10) === today) {
      const k = `leads:${l.id}:${String(l.nfd).slice(0, 16)}`;
      if (rem[k] === "done") continue;
      seenIds.add(`leads:${l.id}`);
      items.push({ key: k, m: "leads", id: l.id, kind: "Follow-up today", title: MODULES.leads.title(l), sub: [l.company, l.phone].filter(Boolean).join(" · "), when: l.nfd, due: false, unread: !seen[k] });
    } else if (String(leadAssignDate(l) || "").slice(0, 10) === today && l.leadStatus === "Not Contacted") {
      const k = `leadnew:${l.id}:${today}`;
      if (rem[k] === "done") continue;
      seenIds.add(`leads:${l.id}`);
      items.push({ key: k, m: "leads", id: l.id, kind: "Lead assigned today", title: MODULES.leads.title(l), sub: [l.company, l.phone].filter(Boolean).join(" · "), when: leadAssignDate(l), due: false, unread: !seen[k] });
    }
  }
  for (const mt of S.data.meetings || []) {
    if (mt.owner === S.me && String(mt.start || "").slice(0, 10) === today && !seenIds.has(`meetings:${mt.id}`)) {
      const k = `meetings:${mt.id}:${String(mt.start).slice(0, 16)}`;
      if (rem[k] === "done") continue;
      seenIds.add(`meetings:${mt.id}`);
      items.push({ key: k, m: "meetings", id: mt.id, kind: "Meeting today", title: MODULES.meetings.title(mt), sub: relatedLabel(mt), when: mt.start, due: false, unread: !seen[k] });
    }
  }
  return items.sort((a, b) => (b.due ? 1 : 0) - (a.due ? 1 : 0) || String(b.when || "").localeCompare(String(a.when || "")));
}

function updateNotifBadge() {
  const btn = $("#notifBtn"), badge = $("#notifBadge");
  if (!btn || !badge) return;
  const items = collectNotifications();
  const unread = items.filter(x => x.unread).length;
  btn.classList.toggle("hasUnread", unread > 0);
  btn.title = unread ? `${unread} notification${unread === 1 ? "" : "s"}` : "Notifications";
  badge.hidden = unread === 0;
  badge.textContent = unread > 99 ? "99+" : String(unread);
}

let notifDone = null;
function notifMenu(anchor, ev) {
  if (notifDone) { const open = $("#menu")?.dataset.for === "notif"; notifDone(); if (open) return; }
  if (acctDone) acctDone();
  closeMenu();
  const items = collectNotifications();
  const m = document.createElement("div");
  m.className = "menu notifMenu"; m.id = "menu"; m.dataset.for = "notif"; m.setAttribute("role", "menu");
  const listHtml = items.length
    ? items.map((x, i) => `<button role="menuitem" class="notifItem ${x.due ? "due" : ""}" data-ni="${i}">
        <span class="notifTop"><span class="notifKind">${esc(x.kind)}</span><span>${esc(x.when ? (x.when.length > 10 ? fmtDT(x.when) : fmtDate(x.when)) : "")}</span></span>
        <span class="notifTitle">${esc(x.title)}</span>
        ${x.sub ? `<span class="notifSub">${esc(x.sub)}</span>` : ""}
      </button>`).join("")
    : `<div class="notifEmpty">No notifications right now.</div>`;
  m.innerHTML = `<div class="notifHead"><b>Notifications (${items.length})</b>${items.some(x => x.unread) ? `<button type="button" class="notifClear" data-nc="seen">Mark all read</button>` : ""}</div>
    <div class="notifList">${listHtml}</div>`;
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, window.innerWidth - m.offsetWidth - 10)) + "px";
  m.style.top = (r.bottom + 6) + "px";
  anchor.setAttribute("aria-expanded", "true");
  const done = () => { if ($("#menu") === m) closeMenu(); else m.remove(); anchor.setAttribute("aria-expanded", "false"); document.removeEventListener("click", off); document.removeEventListener("keydown", onKey); notifDone = null; };
  notifDone = done;
  const off = e => { if (!m.contains(e.target) && !anchor.contains(e.target)) done(); };
  const onKey = e => { if (e.key === "Escape") { done(); anchor.focus(); } };
  m.addEventListener("click", e => {
    const cl = e.target.closest("[data-nc]");
    if (cl) {
      const seen = notifSeenState();
      items.forEach(x => { seen[x.key] = 1; });
      saveNotifSeen(seen);
      updateNotifBadge();
      done();
      return;
    }
    const itEl = e.target.closest("[data-ni]");
    if (!itEl) return;
    const x = items[+itEl.dataset.ni];
    if (x) {
      const seen = notifSeenState();
      seen[x.key] = 1;
      saveNotifSeen(seen);
      updateNotifBadge();
      done();
      openRecord(x.m, x.id);
    }
  });
  document.addEventListener("keydown", onKey);
  setTimeout(() => document.addEventListener("click", off), 0);
  if (ev && ev.detail === 0) m.querySelector("button")?.focus();
}


Object.assign(ACT, {
  waDoc: el => waDoc(el.dataset.m, el.dataset.id),
  bump: el => bumpAttempt(el.dataset.m, el.dataset.id, el.dataset.k),
  newProforma: el => newProforma(el.dataset.id),
  proformaToInvoice: el => proformaToInvoice(el.dataset.id),
});

// add starter templates introduced in v4 to existing CRMs, once, when an Admin opens the app
function seedV4Templates() {
  if (S.mode !== "db" || S.readOnly || !isAdmin() || S._v4seed) return; S._v4seed = 1;
  if (!S.data.templates.length) return;
  const done = S.settings.tplV4 || [];
  const add = DEFAULT_TEMPLATES.filter(t => ["tw15", "tw16"].includes(t.id) && !done.includes(t.id) && !byId("templates", t.id));
  if (!add.length) return;
  add.forEach(t => Store.put("templates", { ...t, createdAt: nowStr(), updatedAt: nowStr(), owner: S.me }));
  S.settings.tplV4 = [...done, ...add.map(t => t.id)]; Store.saveSettings();
}
setInterval(() => { try { if (S.loaded && S.loaded.has && S.loaded.has("templates") && S.loaded.has("settings")) seedV4Templates(); } catch (e) { } }, 4000);

/* =====================================================================
   Bulk import & export — Excel (.xlsx) and CSV
   · download a ready-made template (with drop-down lists + instructions)
   · fill it in Excel / Google Sheets, upload, check problems, import
   · export any view to Excel/CSV; rows with a Record ID update on re-import
   ===================================================================== */

// ---------- zip (store) + crc32
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(files) {
  const enc = new TextEncoder(); const parts = []; const central = []; let off = 0;
  const u16 = n => [n & 255, (n >>> 8) & 255], u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.name); const data = typeof f.data === "string" ? enc.encode(f.data) : f.data; const crc = crc32(data);
    const head = [...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
    parts.push(new Uint8Array(head), name, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), name);
    off += head.length + name.length + data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(off), ...u16(0)]);
  const all = [...parts, ...central, end]; const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0)); let p = 0; all.forEach(a => { out.set(a, p); p += a.length; }); return out;
}
async function unzip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); const out = {}; const dec = new TextDecoder();
  let e = u8.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not a zip");
  let p = dv.getUint32(e + 16, true); const n = dv.getUint16(e + 10, true);
  for (let i = 0; i < n; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
    const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true); const raw = u8.subarray(start, start + csize);
    if (method === 0) out[name] = raw;
    else if (method === 8) out[name] = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
  }
  return out;
}

// ---------- xlsx writer
const xmlEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const colName = i => { let s = ""; i++; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };
const colIndex = ref => { let n = 0; for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
// styles: 0 normal · 1 header · 2 required header · 3 wrap · 4 text (@) · 5 bold · 6 grey header · 7 title
const XLSX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="@"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF520050"/><name val="Calibri"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF6B0F58"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFA3134F"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF8A8A96"/></patternFill></fill></fills>
<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="8"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"><alignment vertical="center"/></xf><xf fontId="1" fillId="3" applyFont="1" applyFill="1"><alignment vertical="center"/></xf><xf applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="164" applyNumberFormat="1"/><xf fontId="2" applyFont="1"><alignment vertical="top"/></xf><xf fontId="1" fillId="4" applyFont="1" applyFill="1"/><xf fontId="3" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
function sheetXml(rows, o = {}) {
  // rows: array of arrays of {v, s, n} or primitives
  const cols = o.widths ? `<cols>${o.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${o.colStyle && o.colStyle[i] ? ` style="${o.colStyle[i]}"` : ""}/>`).join("")}</cols>` : "";
  const pane = o.freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;
  const body = rows.map((r, ri) => `<row r="${ri + 1}"${o.headerHeight && ri === 0 ? ` ht="${o.headerHeight}" customHeight="1"` : ""}>${r.map((c, ci) => {
    const cell = c && typeof c === "object" && !Array.isArray(c) ? c : { v: c }; const ref = colName(ci) + (ri + 1); const s = cell.s ? ` s="${cell.s}"` : "";
    if (cell.v === "" || cell.v == null) return cell.s ? `<c r="${ref}"${s}/>` : "";
    if (typeof cell.v === "number" && isFinite(cell.v)) return `<c r="${ref}"${s}><v>${cell.v}</v></c>`;
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(cell.v)}</t></is></c>`;
  }).join("")}</row>`).join("");
  const dv = o.validations && o.validations.length ? `<dataValidations count="${o.validations.length}">${o.validations.map(v => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorStyle="warning" errorTitle="Not in the list" error="Pick a value from the drop-down list." sqref="${v.sqref}"><formula1>${xmlEsc(v.formula)}</formula1></dataValidation>`).join("")}</dataValidations>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${pane}${cols}<sheetData>${body}</sheetData>${o.filter ? `<autoFilter ref="A1:${colName(rows[0].length - 1)}1"/>` : ""}${dv}</worksheet>`;
}
function buildXlsx(sheets) {
  // sheets: [{name, xml, hidden}]
  const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}"${s.hidden ? ` state="hidden"` : ""} r:id="rId${i + 1}"/>`).join("")}</sheets>${sheets[0].filterName ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${xmlEsc(sheets[0].filterName)}</definedName></definedNames>` : ""}</workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`;
  const root = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  return zipStore([{ name: "[Content_Types].xml", data: ct }, { name: "_rels/.rels", data: root }, { name: "xl/workbook.xml", data: wb }, { name: "xl/_rels/workbook.xml.rels", data: rels }, { name: "xl/styles.xml", data: XLSX_STYLES }, ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml }))]);
}

// ---------- xlsx reader (first sheet)
async function readXlsx(u8) {
  const files = await unzip(u8); const dec = new TextDecoder(); const dp = new DOMParser();
  const xml = n => files[n] ? dp.parseFromString(dec.decode(files[n]), "application/xml") : null;
  const tag = (el, name) => [...el.getElementsByTagName(name)];
  const shared = []; const ss = xml("xl/sharedStrings.xml");
  if (ss) tag(ss, "si").forEach(si => shared.push(tag(si, "t").map(t => t.textContent).join("")));
  let target = "xl/worksheets/sheet1.xml";
  const wb = xml("xl/workbook.xml"), rels = xml("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const first = tag(wb, "sheet").find(s => s.getAttribute("state") !== "hidden") || tag(wb, "sheet")[0];
    const rid = first && (first.getAttribute("r:id") || first.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id"));
    const rel = rid && tag(rels, "Relationship").find(r => r.getAttribute("Id") === rid);
    if (rel) { const t = rel.getAttribute("Target"); target = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, ""); }
  }
  const sh = xml(target); if (!sh) throw new Error("no sheet");
  const rows = [];
  tag(sh, "row").forEach(rw => {
    const ri = Number(rw.getAttribute("r")) - 1; const row = rows[ri] = rows[ri] || [];
    let ci = 0;
    tag(rw, "c").forEach(c => {
      const ref = c.getAttribute("r"); if (ref) ci = colIndex(ref);
      const t = c.getAttribute("t"); const v = tag(c, "v")[0]?.textContent ?? "";
      let val = v;
      if (t === "s") val = shared[Number(v)] ?? "";
      else if (t === "inlineStr") val = tag(c, "t").map(x => x.textContent).join("");
      else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
      row[ci] = { v: String(val), num: !t || t === "n" };
      ci++;
    });
  });
  return [...rows].map(r => (r || []).map(c => c || { v: "" }));
}

// ---------- which columns a module imports/exports
const BULK_SKIP = new Set(["items", "related", "auto"]);
function bulkFields(m) { return MODULES[m].fields.filter(f => !BULK_SKIP.has(f.t) && !f.ro && f.k !== "_title"); }
// modules whose import keeps only the columns people actually upload (e.g. a Facebook / Instagram lead-ads export)
const IMPORT_COLS = { leads: ["leadCreatedAt", "adName", "fullName", "phone", "email", "city", "zip", "state"] };
function importFields(m) { const all = bulkFields(m); const keep = IMPORT_COLS[m]; return keep ? keep.map(k => all.find(f => f.k === k)).filter(Boolean) : all; }
const ID_HEAD = "Record ID (leave blank for new)";
function fieldHelp(m, f) {
  const opts = fieldOptions(m, f);
  switch (f.t) {
    case "select": case "stage": case "pipeline": return ["Pick from the list", opts.join(" · ")];
    case "owner": return ["A user's name — leave blank to assign automatically", opts.join(" · ")];
    case "bool": return ["Yes or No", "Yes · No"];
    case "lookup": return [`Name of an existing ${MODULES[f.lk].one.toLowerCase()}`, opts.length ? opts.slice(0, 8).join(" · ") + (opts.length > 8 ? " …" : "") : `(add ${MODULES[f.lk].label.toLowerCase()} first)`];
    case "date": return ["A date", "2026-12-31 or 31/12/2026"];
    case "datetime": return ["Date and time", "2026-12-31 15:30 or 31/12/2026 3:30 PM"];
    case "number": case "counter": return ["A number", "25"];
    case "currency": return ["Amount in ₹ (digits only)", "150000"];
    case "percent": return ["A percentage", "18"];
    case "phone": return ["Phone number", "+91 98765 43210"];
    case "phones": return ["One or more numbers, separated by commas", "+91 98765 43210, +91 91234 56789"];
    case "email": return ["Email address", "name@company.com"];
    case "url": return ["Website", "www.company.com"];
    case "textarea": return ["Any text", ""];
    default: return ["Text", ""];
  }
}
function fieldOptions(m, f) {
  if (f.t === "select") return f.o || [];
  if (f.t === "stage") return allStageNames();
  if (f.t === "pipeline") return pipelines().map(p => p.name);
  if (f.t === "owner") return S.settings.users || [];
  if (f.t === "bool") return ["Yes", "No"];
  if (f.t === "lookup") return S.data[f.lk].map(r => MODULES[f.lk].title(r)).filter(Boolean).slice(0, 2000);
  return [];
}
function cellOut(m, r, f) {
  const v = getVal(m, r, f.k);
  if (["number", "currency", "percent", "counter"].includes(f.t)) return v === "" || v == null || isNaN(Number(v)) ? "" : Number(v);
  if (f.t === "datetime") return v ? String(v).slice(0, 16).replace("T", " ") : "";
  if (f.t === "bool") return v ? "Yes" : "No";
  return String(plainVal(m, r, f.k) ?? "");
}

// ---------- template + export
function xlsxFor(m, rows, kind) {
  const M = MODULES[m]; const fields = kind === "template" ? importFields(m) : bulkFields(m);
  const head = [...fields.map(f => ({ v: f.l + (f.req ? " *" : ""), s: f.req ? 2 : 1 })), { v: ID_HEAD, s: 6 }];
  const data = rows.map(r => [...fields.map(f => cellOut(m, r, f)), r.id]);
  const lists = []; const validations = [];
  fields.forEach((f, i) => {
    const opts = fieldOptions(m, f); if (!opts.length) return;
    const li = lists.length; lists.push([f.l, ...opts]);
    validations.push({ sqref: `${colName(i)}2:${colName(i)}5000`, formula: `Lists!$${colName(li)}$2:$${colName(li)}$${opts.length + 1}` });
  });
  const listRows = []; const maxL = Math.max(0, ...lists.map(l => l.length));
  for (let r = 0; r < maxL; r++) listRows.push(lists.map(l => r === 0 ? { v: l[r], s: 5 } : (l[r] ?? "")));
  const widths = [...fields.map(f => Math.min(40, Math.max(12, f.l.length + 4, f.t === "textarea" ? 34 : 0, f.t === "phones" ? 30 : 0))), 30];
  const colStyle = [...fields.map(f => ["phone", "phones", "text", "date", "datetime"].includes(f.t) ? 4 : 0), 4];
  const S1 = sheetXml([head, ...data], { freeze: true, widths, colStyle, validations, headerHeight: 22, filter: true });
  // instructions
  const ins = [[{ v: `How to import ${M.label} into HEXAENNEA CRM`, s: 7 }], [""],
    ["1. Fill in one row per " + M.one.toLowerCase() + " on the first sheet (“" + M.label + "”). Don't rename or reorder the header row."],
    ["2. Columns marked * (magenta) are required. Columns with a ▾ have a drop-down list — pick from it."],
    ["3. Save the file (Excel .xlsx or CSV both work) and upload it in the CRM: " + M.label + " → Import / Export → Bulk import."],
    ["4. The CRM checks every row before importing and shows you any problems first. Nothing is saved until you click Import."],
    ["5. To update records in bulk: export to Excel, edit the rows, and import the file back. Rows that keep their Record ID update the existing record; rows with a blank Record ID are added as new."],
    [""], [{ v: "Column", s: 1 }, { v: "Required", s: 1 }, { v: "What to enter", s: 1 }, { v: "Allowed values / example", s: 1 }],
    ...fields.map(f => { const [what, ex] = fieldHelp(m, f); return [{ v: f.l, s: 5 }, f.req ? "Yes" : "", what, { v: ex, s: 3 }]; }),
    [{ v: ID_HEAD, s: 5 }, "", "Filled in by the CRM on export. Leave blank for new records.", ""]];
  const S2 = sheetXml(ins, { widths: [30, 10, 46, 70] });
  const sheets = [{ name: M.label.slice(0, 31), xml: S1, filterName: `'${M.label.slice(0, 31)}'!$A$1:$${colName(head.length - 1)}$1` }, { name: "Instructions", xml: S2 }];
  if (lists.length) sheets.push({ name: "Lists", xml: sheetXml(listRows, { widths: lists.map(() => 26) }), hidden: false });
  return buildXlsx(sheets);
}
function csvFor(m, rows, kind) {
  const fields = kind === "template" ? importFields(m) : bulkFields(m);
  const head = [...fields.map(f => f.l + (f.req ? " *" : "")), ID_HEAD];
  return "﻿" + [head, ...rows.map(r => [...fields.map(f => cellOut(m, r, f)), r.id])].map(r => r.map(csvEsc).join(",")).join("\r\n");
}
function toCsv(m, rows) { return csvFor(m, rows); }
async function saveFile(filename, data, mime) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  let dl = null; try { dl = window.claude?.use ? await window.claude.use("downloads") : null; } catch (e) { dl = null; }
  if (dl) { try { await dl.save({ filename, data: blob }); return true; } catch (e) { if (e && /declin|cancel|abort/i.test(String(e.code || e.message))) return false; } }
  try { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); return true; }
  catch (e) { toast("Couldn't download the file here", true); return false; }
}
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
function downloadTemplate(m, kind) {
  const name = `${MODULES[m].label.replace(/\s+/g, "-")}-import-template.${kind}`;
  if (kind === "xlsx") saveFile(name, xlsxFor(m, [], "template"), XLSX_MIME); else saveFile(name, csvFor(m, [], "template"), "text/csv");
  toast("Template downloading — fill it in and upload it here");
}
function exportRows(m, rows, kind) {
  if (!rows.length) { toast("Nothing to export in this view", true); return; }
  const name = `${MODULES[m].label.replace(/\s+/g, "-")}-${todayStr()}.${kind}`;
  if (kind === "xlsx") saveFile(name, xlsxFor(m, rows, "export"), XLSX_MIME); else saveFile(name, csvFor(m, rows), "text/csv");
  toast(`Exporting ${rows.length} ${MODULES[m].label.toLowerCase()}`);
}

// ---------- turning a cell into a value
const normH = s => String(s ?? "").toLowerCase().replace(/\*/g, "").replace(/[^a-z0-9]/g, "");
const xlSerialDate = n => { const d = new Date(Math.round((Number(n) - 25569) * 864e5)); return { d: `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`, t: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}` }; };
function parseDateText(s) {
  s = s.trim(); let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) { const y = m[3].length === 2 ? "20" + m[3] : m[3]; if (+m[2] > 12 && +m[1] <= 12) return `${y}-${pad2(m[1])}-${pad2(m[2])}`; return `${y}-${pad2(m[2])}-${pad2(m[1])}`; }
  const t = Date.parse(s.replace(/(\d)(st|nd|rd|th)/, "$1")); if (!isNaN(t)) { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
  return null;
}
function parseTimeText(s) {
  const m = String(s).match(/(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?/i); if (!m) return null;
  let h = +m[1]; const ap = (m[3] || "").toLowerCase(); if (ap.startsWith("p") && h < 12) h += 12; if (ap.startsWith("a") && h === 12) h = 0;
  return h < 24 && +m[2] < 60 ? `${pad2(h)}:${m[2]}` : null;
}
function cellIn(m, f, cell, ctx) {
  const raw = String(cell?.v ?? "").trim(); const isNum = cell?.num && raw !== "" && !isNaN(Number(raw));
  if (raw === "") return { v: f.t === "phones" ? [] : f.t === "bool" ? false : ["number", "currency", "percent", "counter"].includes(f.t) ? null : "" };
  const pick = (opts, what) => { const hit = opts.find(o => String(o).toLowerCase() === raw.toLowerCase()) || opts.find(o => normH(o) === normH(raw)); return hit != null ? { v: hit } : { err: `${f.l}: “${raw}” isn't ${what}` }; };
  switch (f.t) {
    case "number": case "currency": case "percent": case "counter": { const n = Number(raw.replace(/[₹,\s%]|rs\.?|inr/gi, "")); return isNaN(n) ? { err: `${f.l}: “${raw}” isn't a number` } : { v: n }; }
    case "select": return pick(f.o || [], "one of the options");
    case "stage": return pick(allStageNames(), "a deal stage");
    case "pipeline": { const p = pipelines().find(p => p.name.toLowerCase() === raw.toLowerCase()); return p ? { v: p.id } : { err: `${f.l}: no pipeline called “${raw}”` }; }
    case "owner": { const u = (S.settings.users || []).find(u => u.toLowerCase() === raw.toLowerCase()) || (S.settings.users || []).find(u => u.toLowerCase().split(" ")[0] === raw.toLowerCase()); return u ? { v: u } : { err: `${f.l}: no user called “${raw}”` }; }
    case "bool": return /^(y|yes|true|1|✓|active)$/i.test(raw) ? { v: true } : /^(n|no|false|0|inactive)$/i.test(raw) ? { v: false } : { err: `${f.l}: use Yes or No` };
    case "lookup": {
      const L = MODULES[f.lk]; const lc = raw.toLowerCase();
      const hit = S.data[f.lk].find(r => String(L.title(r)).toLowerCase() === lc) || S.data[f.lk].find(r => (r.number && r.number.toLowerCase() === lc) || (r.code && String(r.code).toLowerCase() === lc));
      if (hit) return { v: hit.id };
      if (f.lk === "accounts" && ctx.createAccounts) return { v: "__new:" + raw, newAccount: raw };
      return { err: `${f.l}: no ${L.one.toLowerCase()} called “${raw}”${f.lk === "accounts" ? " (tick “Create missing accounts”)" : ""}` };
    }
    case "date": { if (isNum && Number(raw) > 20000) return { v: xlSerialDate(raw).d }; const d = parseDateText(raw); return d ? { v: d } : { err: `${f.l}: “${raw}” isn't a date` }; }
    case "datetime": {
      if (isNum && Number(raw) > 20000) { const x = xlSerialDate(raw); return { v: `${x.d}T${x.t}` }; }
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) { if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(raw)) return { v: raw.slice(0, 16) }; const x = new Date(raw); if (!isNaN(x)) return { v: localDT(x) }; }
      const d = parseDateText(raw); if (!d) return { err: `${f.l}: “${raw}” isn't a date` };
      const rest = raw.replace(/^\S+/, ""); const t = parseTimeText(rest) || "10:00"; return { v: `${d}T${t}` };
    }
    case "email": return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw) ? { v: raw } : { err: `${f.l}: “${raw}” doesn't look like an email` };
    case "phone": return { v: isNum && /e\+?/i.test(raw) ? String(Number(raw)) : raw };
    case "phones": return { v: raw.split(/[,;|/\n]+/).map(x => x.trim()).filter(Boolean) };
    default: return { v: raw };
  }
}

// ---------- the import wizard
function importCsv(m) { bulkImport(m); }
function bulkImport(m) {
  if (!canImportMod(m)) { toast(`You don't have permission to import ${MODULES[m].label.toLowerCase()}.`, true); return; }
  if (noCreate(m)) { toast(`${MODULES[m].label} come only from the Google Sheet import`, true); return; }
  if (!guard()) return;
  const M = MODULES[m];
  if (DOC_MODS.includes(m)) { toast(`${M.label} have line items, so they can't be bulk imported — create them from the ${M.one} form`, true); return; }
  const imp = { m, rows: null, head: [], map: [], opts: { skipDups: true, createAccounts: false, autoOwner: ASSIGN_MODULES.includes(m) } };
  S.bulk = imp;
  openModal(`<div class="mh"><h2>${ic("upload")} Bulk import · ${esc(M.label)}</h2><button class="iconBtn" data-act="closeModal">${ic("x")}</button></div>
    <div class="mb" style="padding-top:14px" id="bkBody">
      <div class="bkSteps"><div class="bkStep"><b>1</b><div><h4>Download the template</h4><p>A ready sheet with the right columns, drop-down lists and instructions.</p><div class="bkBtns"><button class="btn pri" data-bk="tplx">${ic("download")}Excel template</button><button class="btn" data-bk="tplc">CSV template</button></div></div></div>
      <div class="bkStep"><b>2</b><div><h4>Fill it in</h4><p>One row per ${esc(M.one.toLowerCase())} — in Excel, Google Sheets or any spreadsheet. Required columns are marked <b>*</b>.</p></div></div>
      <div class="bkStep"><b>3</b><div><h4>Upload it here</h4><p>You'll see a check of every row before anything is saved.</p></div></div></div>
      <label class="drop" id="bkDrop">${ic("upload")}<b>Drop your Excel or CSV file here</b><span class="muted">or click to choose · .xlsx or .csv</span><input type="file" id="bkFile" hidden accept=".xlsx,.csv,text/csv,${XLSX_MIME}"></label>
      <p class="hint">💡 To <b>update</b> many records at once: <a data-bk="exp">export to Excel</a>, edit the rows, then import the file back here — rows keep their Record ID, so they update instead of duplicating.</p>
    </div>
    <div class="mf" id="bkFoot"><button class="btn" data-act="closeModal">Close</button></div>`, "wide");
  const body = $("#bkBody");
  body.addEventListener("click", e => {
    const b = e.target.closest("[data-bk]"); if (!b) return; e.preventDefault();
    if (b.dataset.bk === "tplx") downloadTemplate(m, "xlsx");
    if (b.dataset.bk === "tplc") downloadTemplate(m, "csv");
    if (b.dataset.bk === "exp") exportRows(m, listRows(m), "xlsx");
  });
  const drop = $("#bkDrop");
  ["dragover", "dragenter"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("on"); }));
  ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("on"); }));
  drop.addEventListener("drop", e => { const f = e.dataTransfer.files[0]; if (f) bulkRead(f); });
  $("#bkFile").onchange = e => { const f = e.target.files[0]; if (f) bulkRead(f); };
}
async function bulkRead(file) {
  const imp = S.bulk; const m = imp.m;
  let grid;
  try {
    if (/\.xlsx$/i.test(file.name) || file.type === XLSX_MIME) grid = await readXlsx(new Uint8Array(await file.arrayBuffer()));
    else if (/\.xls$/i.test(file.name)) { toast("That's an old .xls file — in Excel use File → Save As → Excel Workbook (.xlsx), or CSV", true); return; }
    else grid = parseCsv((await file.text()).replace(/^﻿/, "")).map(r => r.map(v => ({ v })));
  } catch (e) { console.warn(e); toast("Couldn't read that file. Save it as .xlsx or .csv and try again.", true); return; }
  grid = grid.filter(r => r && r.some(c => String(c?.v ?? "").trim() !== ""));
  imp.note = "";
  if (m === "leads") { const meta = metaLeadGrid(grid); if (meta) { grid = meta.grid; imp.note = meta.note; } }
  if (grid.length < 2) { toast("No data rows found — fill in at least one row under the headers", true); return; }
  imp.file = file.name; imp.head = grid[0].map(c => String(c?.v ?? "").trim()); imp.rows = grid.slice(1);
  const fields = importFields(m);
  imp.map = imp.head.map(h => {
    const n = normH(h); if (!n) return "";
    if (n.startsWith("recordid") || n === "id") return "__id";
    if (m === "leads" && ["createdtime", "createddate", "createdat", "leaddate"].includes(n)) return "leadCreatedAt";
    return (fields.find(f => normH(f.l) === n || normH(f.k) === n) || fields.find(f => n.length > 3 && (normH(f.l).startsWith(n) || n.startsWith(normH(f.l)))))?.k || "";
  });
  bulkCheck();
}
// Facebook / Instagram lead-ads export (Meta Leads Center) → the lead import columns.
// Only ad_name, full_name, phone_number, email, city and post_code are kept, as uploaded
// (just Meta's "p:" / "z:" prefixes removed); every other column is ignored.
function metaLeadGrid(grid) {
  const head = grid[0].map(c => normH(c?.v));
  const col = k => head.indexOf(k);
  const ci = { created: col("createdtime"), ad: col("adname"), name: col("fullname"), phone: col("phonenumber"), email: col("email"), city: col("city"), zip: col("postcode") };
  if (ci.name < 0 || ci.phone < 0) return null;
  const val = (r, i) => (i < 0 ? "" : String(r[i]?.v ?? "").trim());
  const out = [["Lead Created Time", "Ad Name", "Full Name", "Phone", "Email", "City", "PIN / Zip code"].map(v => ({ v }))];
  let junk = 0, badEmail = 0;
  for (const r of grid.slice(1)) {
    if (normH(r[0]?.v) === "id" || normH(val(r, ci.name)) === "fullname") continue; // header row repeated mid-file
    const name = val(r, ci.name);
    if (!name || /<test lead/i.test(name)) { junk++; continue; }
    let ad = val(r, ci.ad); if (/enough permission/i.test(ad)) ad = "";
    let email = val(r, ci.email); if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { email = ""; badEmail++; }
    out.push([val(r, ci.created), ad, name, val(r, ci.phone).replace(/^p:/i, ""), email, val(r, ci.city), val(r, ci.zip).replace(/^z:/i, "")].map(v => ({ v })));
  }
  const note = `Facebook / Instagram lead-ads file detected: importing created time, ad name, full name, phone, email, city and post code as uploaded; all other columns are ignored.${junk ? ` ${junk} test or empty row${junk > 1 ? "s" : ""} left out.` : ""}${badEmail ? ` ${badEmail} invalid email${badEmail > 1 ? "s" : ""} left blank.` : ""}`;
  return { grid: out, note };
}
function bulkCheck() {
  const imp = S.bulk; const m = imp.m; const M = MODULES[m];
  const ctx = imp.opts; const out = []; const newAccts = new Set();
  const used = imp.map.map((k, i) => [i, k]).filter(x => x[1] && x[1] !== "__id");
  const idCol = imp.map.indexOf("__id");
  const seen = new Map(); // phone/email → first row number in this file
  imp.rows.forEach((row, i) => {
    const rec = {}; const errs = []; const id = idCol >= 0 ? String(row[idCol]?.v ?? "").trim() : "";
    const old = id ? byId(m, id) : null;
    if (id && !old) errs.push(`Record ID “${id}” isn't in the CRM (clear it to add as new)`);
    if (old && !canEdit(m, old)) errs.push("You don't have permission to edit this record");
    if (!old && !canCreate(m)) errs.push("You don't have permission to create records");
    for (const [ci, k] of used) {
      const f = fieldOf(m, k); const r = cellIn(m, f, row[ci], ctx);
      if (r.err) errs.push(r.err); else { rec[k] = r.v; if (r.newAccount) newAccts.add(r.newAccount); }
    }
    if (!old) M.fields.forEach(f => { if (f.req && !BULK_SKIP.has(f.t) && (rec[f.k] === "" || rec[f.k] == null || (Array.isArray(rec[f.k]) && !rec[f.k].length))) errs.push(`${f.l} is required`); });
    let dup = null;
    if (!old && !errs.length && ["leads", "contacts", "accounts"].includes(m)) { const d = findDups(m, rec); if (d.length) dup = `${d[0][2]} as ${MODULES[d[0][0]].one.toLowerCase()} “${MODULES[d[0][0]].title(d[0][1])}”`; }
    if (!old && !errs.length && ["leads", "contacts", "accounts"].includes(m)) {
      const keys = [...[rec.phone, rec.mobile, ...(rec.phones || [])].map(digits10).filter(x => x.length === 10).map(x => "p" + x), ...(rec.email ? ["e" + String(rec.email).trim().toLowerCase()] : [])];
      const hit = keys.find(k => seen.has(k));
      if (hit && !dup) dup = `same ${hit[0] === "p" ? "phone" : "email"} as row ${seen.get(hit)} in this file`;
      if (!hit) keys.forEach(k => seen.set(k, i + 2));
    }
    out.push({ n: i + 2, rec, old, errs, dup, row });
  });
  imp.checked = out; imp.newAccts = [...newAccts];
  const ready = out.filter(x => !x.errs.length && !(x.dup && ctx.skipDups));
  const nNew = ready.filter(x => !x.old).length, nUpd = ready.filter(x => x.old).length;
  const bad = out.filter(x => x.errs.length), dups = out.filter(x => !x.errs.length && x.dup);
  const fields = importFields(m); const ignored = imp.head.filter((h, i) => h && !imp.map[i]);
  const missingReq = M.fields.filter(f => f.req && !BULK_SKIP.has(f.t) && !imp.map.includes(f.k));
  const nameOf = x => { try { return M.title({ ...(x.old || {}), ...x.rec }) || "—"; } catch (e) { return "—"; } };
  $("#bkBody").innerHTML = `
    <div class="bkFile">${ic("file")}<b>${esc(imp.file)}</b><span class="muted">${imp.rows.length} rows · ${imp.head.filter(Boolean).length} columns</span><span class="sp"></span><button class="btn sm" data-bk2="again">Choose another file</button></div>
    <div class="bkStats"><div class="ok"><b>${nNew}</b><span>new ${esc(M.label.toLowerCase())} to add</span></div><div class="up"><b>${nUpd}</b><span>existing to update</span></div><div class="bad"><b>${bad.length}</b><span>rows with problems</span></div><div class="dup"><b>${dups.length}</b><span>possible duplicates</span></div></div>
    ${imp.note ? `<p class="hint">ℹ️ ${esc(imp.note)}</p>` : ""}
    ${missingReq.length ? `<div class="bkWarn">⚠️ Required column${missingReq.length > 1 ? "s" : ""} not found: <b>${missingReq.map(f => esc(f.l)).join(", ")}</b>. Match it below, or use the template.</div>` : ""}
    <div class="bkOpts">
      ${["leads", "contacts", "accounts"].includes(m) ? `<label class="chk"><input type="checkbox" data-bko="skipDups" ${ctx.skipDups ? "checked" : ""}> Skip possible duplicates (same phone or email already in the CRM or earlier in this file)</label>` : ""}
      ${fields.some(f => f.t === "lookup" && f.lk === "accounts" && imp.map.includes(f.k)) ? `<label class="chk"><input type="checkbox" data-bko="createAccounts" ${ctx.createAccounts ? "checked" : ""}> Create missing accounts${imp.newAccts.length ? ` (${imp.newAccts.length} new)` : ""}</label>` : ""}
      ${ASSIGN_MODULES.includes(m) ? `<label class="chk"><input type="checkbox" data-bko="autoOwner" ${ctx.autoOwner ? "checked" : ""}> Auto-assign an owner when the owner cell is blank</label>` : ""}
    </div>
    ${bad.length ? `<div class="fsec">Rows with problems — these will be skipped</div><div class="tblWrap bkTbl"><table class="grid"><thead><tr><th>Row</th><th>${esc(M.one)}</th><th>Problem</th></tr></thead><tbody>${bad.slice(0, 60).map(x => `<tr><td>${x.n}</td><td>${esc(nameOf(x))}</td><td class="bkErr">${x.errs.map(esc).join("<br>")}</td></tr>`).join("")}</tbody></table></div>${bad.length > 60 ? `<p class="hint">…and ${bad.length - 60} more. Download the problem rows to see them all.</p>` : ""}` : ""}
    ${dups.length ? `<details class="bkDet" ${bad.length ? "" : "open"}><summary>Possible duplicates (${dups.length}) — ${ctx.skipDups ? "will be skipped" : "will be imported anyway"}</summary><div class="tblWrap bkTbl"><table class="grid"><tbody>${dups.slice(0, 40).map(x => `<tr><td>${x.n}</td><td>${esc(nameOf(x))}</td><td class="muted">${esc(x.dup)}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
    ${ready.length ? `<details class="bkDet"><summary>Preview the first ${Math.min(5, ready.length)} rows to import</summary><div class="tblWrap bkTbl"><table class="grid"><thead><tr><th>Row</th>${used5(imp).map(k => `<th>${esc(fieldOf(m, k).l)}</th>`).join("")}</tr></thead><tbody>${ready.slice(0, 5).map(x => `<tr><td>${x.n}${x.old ? ` <span class="pill blue">update</span>` : ""}</td>${used5(imp).map(k => `<td>${esc(previewVal(m, k, x.rec[k]))}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>` : ""}
    <details class="bkDet" ${missingReq.length ? "open" : ""}><summary>Check column matching${ignored.length ? ` · ${ignored.length} column${ignored.length > 1 ? "s" : ""} ignored` : " · all matched ✓"}</summary><div class="fg" style="margin-top:8px">${imp.head.map((h, i) => h ? `<div class="fi"><label>${esc(h)}</label><select data-bkmap="${i}"><option value="">— Ignore this column —</option><option value="__id" ${imp.map[i] === "__id" ? "selected" : ""}>Record ID</option>${fields.map(f => `<option value="${f.k}" ${imp.map[i] === f.k ? "selected" : ""}>${esc(f.l)}</option>`).join("")}</select></div>` : "").join("")}</div></details>`;
  $("#bkFoot").innerHTML = `${bad.length ? `<button class="btn" data-bk2="errs">${ic("download")}Download problem rows</button>` : ""}<span style="flex:1"></span><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-bk2="go" ${ready.length ? "" : "disabled"}>${ic("upload")}Import ${ready.length} ${ready.length === 1 ? "row" : "rows"}</button>`;
  const modal = $(".modal");
  modal.onchange = e => {
    const o = e.target.closest("[data-bko]"); if (o) { imp.opts[o.dataset.bko] = o.checked; bulkCheck(); return; }
    const s = e.target.closest("[data-bkmap]"); if (s) { imp.map[+s.dataset.bkmap] = s.value; bulkCheck(); }
  };
  modal.onclick = e => {
    const b = e.target.closest("[data-bk2]"); if (!b) return;
    if (b.dataset.bk2 === "again") { bulkImport(m); return; }
    if (b.dataset.bk2 === "errs") downloadProblems(imp, bad);
    if (b.dataset.bk2 === "go") bulkRun(ready);
  };
}
const used5 = imp => imp.map.filter(k => k && k !== "__id").slice(0, 6);
function previewVal(m, k, v) { const f = fieldOf(m, k); if (v == null) return ""; if (f.t === "lookup") return String(v).startsWith("__new:") ? String(v).slice(6) + " (new)" : lookupName(f.lk, v); if (Array.isArray(v)) return v.join(", "); if (f.t === "bool") return v ? "Yes" : "No"; if (f.t === "datetime") return fmtDT(v); if (f.t === "date") return fmtDate(v); if (f.t === "pipeline") return pipeById(v).name; return String(v); }
function downloadProblems(imp, list) {
  const head = [...imp.head, "Problem"];
  const rows = list.map(x => [...imp.head.map((h, i) => x.row[i]?.v ?? ""), x.errs.join("; ") || x.dup || "Skipped"]);
  saveFile(`${MODULES[imp.m].label.replace(/\s+/g, "-")}-import-problems.csv`, "﻿" + [head, ...rows].map(r => r.map(csvEsc).join(",")).join("\r\n"), "text/csv");
}
async function bulkRun(ready) {
  const imp = S.bulk; const m = imp.m; const M = MODULES[m];
  $("#bkFoot").innerHTML = `<span class="muted" id="bkProgT">Importing…</span>`;
  $("#bkBody").innerHTML = `<div class="bkProg"><div class="bkBar"><span id="bkBar" style="width:0%"></span></div><div class="muted" id="bkProgN">0 of ${ready.length}</div></div>`;
  // create missing accounts first
  const acctIds = {};
  for (const name of imp.newAccts || []) { if (!ready.some(x => Object.values(x.rec).includes("__new:" + name))) continue; const a = saveRecord("accounts", { name, type: "Prospect", owner: S.me }, true, { createdMsg: "Created by bulk import" }); if (a) acctIds["__new:" + name] = a.id; }
  let nNew = 0, nUpd = 0, nFail = 0; const fails = [];
  for (let i = 0; i < ready.length; i++) {
    const x = ready[i]; const rec = { ...x.rec };
    Object.keys(rec).forEach(k => { if (typeof rec[k] === "string" && rec[k].startsWith("__new:")) rec[k] = acctIds[rec[k]] || ""; });
    try {
      if (x.old) { const cur = byId(m, x.old.id); saveRecord(m, { ...clone(cur), ...rec }, false); nUpd++; }
      else { const autoOwn = imp.opts.autoOwner && !rec.owner; saveRecord(m, rec, true, { createdMsg: `Imported from ${imp.file}`, auto: autoOwn }); nNew++; }
    } catch (e) { console.warn(e); nFail++; fails.push({ ...x, errs: ["Couldn't save: " + (e.message || e)] }); }
    if (i % 20 === 19 || i === ready.length - 1) { $("#bkBar").style.width = `${Math.round((i + 1) / ready.length * 100)}%`; $("#bkProgN").textContent = `${i + 1} of ${ready.length}`; await new Promise(r => setTimeout(r, 25)); }
  }
  const skipped = imp.checked.length - ready.length + nFail;
  const allBad = [...imp.checked.filter(x => !ready.includes(x)), ...fails];
  $("#bkBody").innerHTML = `<div class="bkDone"><div class="bkTick">${ic("check")}</div><h3>Import finished</h3>
    <div class="bkStats"><div class="ok"><b>${nNew}</b><span>added</span></div><div class="up"><b>${nUpd}</b><span>updated</span></div><div class="bad"><b>${skipped}</b><span>skipped</span></div>${imp.newAccts && Object.keys(acctIds).length ? `<div class="dup"><b>${Object.keys(acctIds).length}</b><span>accounts created</span></div>` : ""}</div></div>`;
  $("#bkFoot").innerHTML = `${skipped ? `<button class="btn" id="bkSkip">${ic("download")}Download skipped rows</button>` : ""}<span style="flex:1"></span><button class="btn pri" data-act="closeModal">Done</button>`;
  if ($("#bkSkip")) $("#bkSkip").onclick = () => downloadProblems(imp, allBad);
  toast(`Imported ${nNew} new${nUpd ? ` · updated ${nUpd}` : ""}${skipped ? ` · skipped ${skipped}` : ""}`);
  scheduleRender();
}

// ---------- menus + settings card
function bulkMenu(el, m) {
  const st = lvState(m); const sel = st.sel.size;
  const imp = !DOC_MODS.includes(m) && !noCreate(m) && canImportMod(m);
  const exp = canExportMod(m);
  showMenu(el, [
    ...(imp ? [{ label: "Bulk import from Excel / CSV…", icon: "upload", fn: () => bulkImport(m) }, { label: "Download blank template (Excel)", icon: "download", fn: () => downloadTemplate(m, "xlsx") }, { label: "Download blank template (CSV)", icon: "download", fn: () => downloadTemplate(m, "csv") }, ...(exp ? ["-"] : [])] : []),
    ...(exp ? [
      { label: `Export this view to Excel (${listRows(m).length})`, icon: "download", fn: () => exportRows(m, listRows(m), "xlsx") },
      { label: "Export this view to CSV", icon: "download", fn: () => exportRows(m, listRows(m), "csv") },
      ...(sel ? [{ label: `Export ${sel} selected to Excel`, icon: "download", fn: () => exportRows(m, S.data[m].filter(r => st.sel.has(r.id)), "xlsx") }] : []),
    ] : []),
  ]);
}
function bulkCard() {
  const mods = MOD_KEYS.filter(k => !noCreate(k) && canOpen(k) && (canImportMod(k) || canExportMod(k)));
  if (!mods.length) return "";
  const cur = mods.includes(S.bulkMod) ? S.bulkMod : mods[0];
  const opts = mods.map(k => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(MODULES[k].label)}</option>`).join("");
  return `<div class="card" style="margin-top:14px"><div class="cardH"><h3>${ic("upload")} Bulk import & export</h3></div><div class="cardB">
    <p class="hint" style="margin-top:0">Add or update hundreds of records at once. Download a template, fill it in Excel or Google Sheets, and upload it — every row is checked before anything is saved.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select id="bkMod" style="width:auto">${opts}</select>
      ${mods.some(canImportMod) ? `<button class="btn pri" data-act="bkGo" data-v="import">${ic("upload")}Bulk import…</button>` : ""}<button class="btn" data-act="bkGo" data-v="tplx">${ic("download")}Excel template</button><button class="btn" data-act="bkGo" data-v="tplc">CSV template</button><button class="btn" data-act="bkGo" data-v="expx">${ic("download")}Export all to Excel</button></div></div></div>`;
}
Object.assign(ACT, {
  bulkMenu: el => { const m = el.dataset.m; if (canImportMod(m) || canExportMod(m)) bulkMenu(el, m); },
  bkGo: el => {
    const m = $("#bkMod").value; S.bulkMod = m;
    if (el.dataset.v === "import") { bulkImport(m); return; }
    if (el.dataset.v === "tplx") { if (!canImportMod(m)) toast("You don't have import permission for this module.", true); else if (DOC_MODS.includes(m)) toast("Quotes, proformas and invoices can't be bulk imported", true); else downloadTemplate(m, "xlsx"); return; }
    if (el.dataset.v === "tplc") { if (!canImportMod(m)) toast("You don't have import permission for this module.", true); else if (DOC_MODS.includes(m)) toast("Quotes, proformas and invoices can't be bulk imported", true); else downloadTemplate(m, "csv"); return; }
    if (el.dataset.v === "expx") { if (!canExportMod(m)) toast("You don't have export permission for this module.", true); else exportRows(m, vis(m), "xlsx"); }
  },
});

/** Starts the CRM engine against the DOM rendered by <CrmShell/>. Call once. */
export function startCrm(): void { boot(); }
// used by the sign-in dialogs (src/auth) so they look and behave like the CRM's own
export { openModal, closeModal, toast, BRAND_PNG };

