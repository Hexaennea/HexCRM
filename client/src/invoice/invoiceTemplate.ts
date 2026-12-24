/* =====================================================================
   HEX CRM — fixed invoice template (HTML + CSS) and PDF export.

   One template renders the on-screen preview and the PDF, so what you see
   is exactly what is downloaded or shared. Layout follows the Hexaennea
   tax-invoice format: logo / company / title header, Bill To block, blue
   item table, totals with amount in words, signature, then a second page
   with bank details and terms & conditions.

   The PDF is made by drawing each A4 page with html2canvas-pro and placing
   it in a jsPDF document. Both libraries load only when a PDF is needed.
   ===================================================================== */
import "@fontsource/noto-serif/latin-400.css";
import "@fontsource/noto-serif/latin-700.css";
import INVOICE_CSS from "./invoice.css?raw";

export interface InvoiceItem {
  name: string;
  note?: string;
  hsn?: string;
  rate: number;
  qty: number;
  amount: number;
}

export interface InvoiceRow {
  label: string;
  value: string;
}

export interface InvoiceData {
  /** "TAX INVOICE", "PROFORMA INVOICE" or "QUOTATION" */
  title: string;
  /** e.g. "ORIGINAL FOR RECIPIENT"; left out for quotes */
  copyLabel?: string;
  /** label / value / whether the value is bold */
  meta: [string, string, boolean][];
  seller: {
    name: string;
    gstin?: string;
    address: string[];
    contact?: string;
    logo?: string;
    signature?: string;
  };
  billTo: {
    name: string;
    lines: { label?: string; value: string }[];
  };
  items: InvoiceItem[];
  totalQty: number;
  amountInWords: string;
  /** rows above the TOTAL line, e.g. Taxable Amount, Discount, CGST */
  totals: InvoiceRow[];
  total: string;
  /** rows under TOTAL, e.g. Paid / Balance Due */
  after: InvoiceRow[];
  bank: InvoiceRow[];
  /** inline SVG of the UPI QR code, if any */
  upiQr?: string;
  terms: string[];
  footer?: string;
}

const A4_W = 794; // CSS px at 96 dpi
const A4_H = 1123;
const CONT_TOP = 48; // top margin on a continuation page
const FRAME = 22; // page border, px in from the paper edge (matches invoice.css)
const BOTTOM = 48; // space kept free at the foot of a sheet when a page is cut

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** Amount as shown on the invoice: 2 decimals, no currency symbol, no grouping. */
export const invMoney = (n: number) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

/** "Tamil Nadu" → "33-TAMILNADU" (GST state code + name, as on GST invoices) */
const GST_STATE_CODES: Record<string, string> = {
  "jammu and kashmir": "01", "himachal pradesh": "02", "punjab": "03", "chandigarh": "04", "uttarakhand": "05",
  "haryana": "06", "delhi": "07", "rajasthan": "08", "uttar pradesh": "09", "bihar": "10", "sikkim": "11",
  "arunachal pradesh": "12", "nagaland": "13", "manipur": "14", "mizoram": "15", "tripura": "16", "meghalaya": "17",
  "assam": "18", "west bengal": "19", "jharkhand": "20", "odisha": "21", "chhattisgarh": "22", "madhya pradesh": "23",
  "gujarat": "24", "dadra and nagar haveli and daman and diu": "26", "maharashtra": "27", "karnataka": "29",
  "goa": "30", "lakshadweep": "31", "kerala": "32", "tamil nadu": "33", "puducherry": "34",
  "andaman and nicobar islands": "35", "telangana": "36", "andhra pradesh": "37", "ladakh": "38",
};
export function placeOfSupply(state: string): string {
  const s = String(state || "").trim();
  if (!s) return "";
  const code = GST_STATE_CODES[s.toLowerCase()];
  return code ? `${code}-${s.toUpperCase().replace(/\s+/g, "")}` : s.toUpperCase();
}

/** Splits terms text into separate points, dropping any "1." / "-" the user typed. */
export function splitTerms(text: string): string[] {
  return String(text || "")
    .split(/\r?\n/)
    .map(l => l.trim().replace(/^(\d+[.)]|[-•*])\s*/, ""))
    .filter(Boolean);
}

function pageOne(d: InvoiceData): string {
  const s = d.seller;
  const head = `
    <header class="hx-head">
      <div class="hx-logo">${s.logo ? `<img src="${esc(s.logo)}" alt="">` : ""}</div>
      <div class="hx-co">
        <div class="hx-co-name">${esc(s.name)}</div>
        ${s.gstin ? `<div class="hx-co-gst">GSTIN ${esc(s.gstin)}</div>` : ""}
        ${s.address.map(a => `<div>${esc(a)}</div>`).join("")}
        ${s.contact ? `<div class="hx-co-gst">${esc(s.contact)}</div>` : ""}
      </div>
      <div class="hx-meta">
        <div class="hx-title">${esc(d.title)}</div>
        ${d.copyLabel ? `<div class="hx-copy">${esc(d.copyLabel)}</div>` : ""}
        <div class="hx-mgrid">${d.meta.map(([k, v, b]) => `<span class="hx-mk">${esc(k)}</span><span class="hx-mv">${b ? `<b>${esc(v || "-")}</b>` : esc(v || "-")}</span>`).join("")}</div>
      </div>
    </header>`;

  const bill = `
    <section class="hx-bill" data-brk>
      <div class="hx-lbl">Bill To:</div>
      <div class="hx-bill-name">${esc(d.billTo.name || "-")}</div>
      ${d.billTo.lines.map(l => `<div>${l.label ? `<b>${esc(l.label)}:</b> ` : ""}${esc(l.value)}</div>`).join("")}
    </section>`;

  const rows = d.items.map((it, i) => `
      <tbody class="hx-it" data-brk>
        <tr>
          <td class="c-no">${i + 1}</td>
          <td class="c-item"><b>${esc(it.name)}</b></td>
          <td class="c-hsn">${esc(it.hsn || "-")}</td>
          <td class="c-rate"><b>${invMoney(it.rate)}</b></td>
          <td class="c-qty">${esc(fmtQty(it.qty))}</td>
          <td class="c-amt">${invMoney(it.amount)}</td>
        </tr>
        ${it.note ? `<tr class="hx-note"><td></td><td colspan="5">${esc(it.note).replace(/\n/g, "<br>")}</td></tr>` : ""}
      </tbody>`).join("");

  const table = `
    <table class="hx-items">
      <colgroup><col class="c-no"><col class="c-item"><col class="c-hsn"><col class="c-rate"><col class="c-qty"><col class="c-amt"></colgroup>
      <thead><tr><th class="c-no">#</th><th class="c-item">Item</th><th class="c-hsn">HSN/SAC</th><th class="c-rate">Rate/Item</th><th class="c-qty">Qty</th><th class="c-amt">Amount</th></tr></thead>
      ${rows || `<tbody class="hx-it"><tr><td></td><td colspan="5" class="hx-empty">No items</td></tr></tbody>`}
    </table>`;

  const totals = `
    <section class="hx-tot" data-brk>
      <div class="hx-tot-l">
        <div class="hx-tl"><b>Total Items / Qty:</b><span>${d.items.length}/${esc(fmtQty(d.totalQty))}</span></div>
        <div class="hx-tl"><b>Total Amount(in words):</b><span>${esc(d.amountInWords)}</span></div>
      </div>
      <div class="hx-tot-r">
        ${d.totals.map(r => `<div class="hx-tr"><span>${esc(r.label)}</span><b>${esc(r.value)}</b></div>`).join("")}
        <div class="hx-tr hx-grand"><b>TOTAL</b><b>${esc(d.total)}</b></div>
        ${d.after.map(r => `<div class="hx-tr hx-after"><span>${esc(r.label)}</span><b>${esc(r.value)}</b></div>`).join("")}
      </div>
    </section>
    <hr class="hx-rule">
    <section class="hx-sign" data-brk>
      <div>For ${esc(s.name)}</div>
      ${s.signature ? `<img src="${esc(s.signature)}" alt="">` : `<div class="hx-sign-space"></div>`}
    </section>`;

  return `<div class="hx-page">${head}${bill}${table}${totals}</div>`;
}

function pageTwo(d: InvoiceData): string {
  if (!d.bank.length && !d.terms.length && !d.footer) return "";
  const bank = d.bank.length ? `
    <section class="hx-bank" data-brk>
      <div class="hx-bank-list">
        <h3>BANK DETAILS</h3>
        <div class="hx-bgrid">${d.bank.map(r => `<b>${esc(r.label)}</b><span>${esc(r.value)}</span>`).join("")}</div>
      </div>
      ${d.upiQr ? `<div class="hx-qr">${d.upiQr}<div>Scan to pay with UPI</div></div>` : ""}
    </section>` : "";
  const terms = d.terms.length ? `
    <section class="hx-terms">
      <h3>TERMS &amp; CONDITIONS</h3>
      <ol>${d.terms.map(t => `<li data-brk>${esc(t)}</li>`).join("")}</ol>
    </section>` : "";
  const foot = d.footer ? `<footer class="hx-foot">${esc(d.footer)}</footer>` : "";
  return `<div class="hx-page hx-page2">${bank}${terms}${foot}</div>`;
}

const fmtQty = (q: number) => {
  const n = Number(q) || 0;
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
};

/** The invoice as HTML: a `.hxinv` root holding one `.hx-page` per A4 page. */
export function renderInvoiceHtml(d: InvoiceData): string {
  return `<div class="hxinv">${pageOne(d)}${pageTwo(d)}</div>`;
}

/** Puts the template's stylesheet into the document once. */
export function ensureInvoiceStyles(): void {
  if (document.getElementById("hxinv-css")) return;
  const st = document.createElement("style");
  st.id = "hxinv-css";
  st.textContent = INVOICE_CSS;
  document.head.appendChild(st);
}

/** Scales the preview pages to fit the width of their container. */
export function fitInvoicePreview(root: HTMLElement): void {
  const inv = root.querySelector<HTMLElement>(".hxinv");
  if (!inv) return;
  const fit = () => {
    const cs = getComputedStyle(root);
    const w = root.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2;
    inv.style.setProperty("zoom", String(Math.min(1, w / A4_W)));
  };
  fit();
  const ro = new ResizeObserver(fit);
  ro.observe(root);
}

async function whenReady(el: HTMLElement): Promise<void> {
  const imgs = [...el.querySelectorAll("img")];
  await Promise.all(imgs.map(img => (img.complete ? Promise.resolve() : new Promise<void>(res => { img.onload = img.onerror = () => res(); }))));
  try {
    const fonts = document.fonts;
    await Promise.all([fonts.load('400 12px "Noto Serif"'), fonts.load('700 12px "Noto Serif"')]);
    await fonts.ready;
  } catch { /* falls back to Georgia */ }
}

/** Bottom of the lowest visible element on the page, in px from the page top. */
function contentEnd(page: HTMLElement): number {
  const top = page.getBoundingClientRect().top;
  let end = 0;
  page.querySelectorAll<HTMLElement>("*").forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.width > 0) end = Math.max(end, r.bottom - top);
  });
  return Math.ceil(Math.min(page.scrollHeight, end || page.scrollHeight));
}

/** Where to cut a tall page so no row is split: bottoms of [data-brk] blocks. */
function cutPoints(page: HTMLElement): number[] {
  const top = page.getBoundingClientRect().top;
  // where the content really ends (not the page's empty bottom padding), so a page that fits
  // is never cut into a second, blank sheet
  const total = contentEnd(page);
  const marks = [...page.querySelectorAll<HTMLElement>("[data-brk]")]
    .map(el => Math.ceil(el.getBoundingClientRect().bottom - top))
    .sort((a, b) => a - b);
  const cuts: number[] = [];
  let start = 0, room = A4_H - BOTTOM;
  while (total - start > room) {
    const fit = marks.filter(y => y > start + 40 && y <= start + room);
    const cut = fit.length ? fit[fit.length - 1] : start + room;
    cuts.push(cut);
    start = cut;
    room = A4_H - CONT_TOP - BOTTOM;
  }
  return cuts;
}

/** Renders the invoice HTML to an A4 PDF and returns the file's bytes. */
export async function invoicePdfBytes(d: InvoiceData): Promise<Uint8Array> {
  ensureInvoiceStyles();
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import("jspdf"), import("html2canvas-pro")]);

  // Laid out at true A4 size behind the app, where html2canvas can read it.
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:0;top:0;width:${A4_W}px;z-index:-1;pointer-events:none;background:#fff`;
  host.innerHTML = renderInvoiceHtml(d);
  host.querySelector(".hxinv")?.classList.add("hx-print");
  document.body.appendChild(host);

  try {
    await whenReady(host);
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
    const mmPerPx = 210 / A4_W;
    const scale = 2;
    let first = true;

    for (const page of [...host.querySelectorAll<HTMLElement>(".hx-page")]) {
      const cuts = cutPoints(page);
      const canvas = await html2canvas(page, { scale, backgroundColor: "#ffffff", useCORS: true, logging: false, windowWidth: A4_W });
      const end = Math.min(page.scrollHeight, contentEnd(page) + 8);
      const edges = [0, ...cuts, end];
      for (let i = 0; i < edges.length - 1; i++) {
        const y0 = edges[i], y1 = Math.min(edges[i + 1], end);
        if (y1 - y0 < 2) continue; // nothing left to print: no blank sheet
        const h = Math.max(1, y1 - y0);
        const slice = document.createElement("canvas");
        slice.width = canvas.width;
        slice.height = Math.round(h * scale);
        const g = slice.getContext("2d")!;
        g.fillStyle = "#fff";
        g.fillRect(0, 0, slice.width, slice.height);
        g.drawImage(canvas, 0, Math.round(y0 * scale), canvas.width, slice.height, 0, 0, slice.width, slice.height);
        if (!first) pdf.addPage();
        first = false;
        const offset = i === 0 ? 0 : CONT_TOP;
        pdf.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", 0, offset * mmPerPx, 210, h * mmPerPx, undefined, "FAST");
        pdf.setDrawColor(0, 0, 0);
        pdf.setLineWidth(0.26); // 1px at 96 dpi
        pdf.rect(FRAME * mmPerPx, FRAME * mmPerPx, (A4_W - 2 * FRAME) * mmPerPx, (A4_H - 2 * FRAME) * mmPerPx, "S");
      }
    }
    return new Uint8Array(pdf.output("arraybuffer"));
  } finally {
    host.remove();
  }
}
