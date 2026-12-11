// Quotes, proformas, invoices: line items, totals, conversions, payments, PDFs.
import { w, go, act, openRecord, createViaForm, count, rows, doc, text, closeModal, modalOpen, pickFirst, setField, clickPrimaryInModal } from "../lib.mjs";

/** Adds one product line to the open document form. */
async function addLine(p) {
  await p.evaluate(() => document.querySelector("#modal #addLine")?.click());
  await w(300);
  await p.evaluate(() => {
    const sel = [...document.querySelectorAll('#modal select[data-f="productId"]')].pop();
    const o = sel && [...sel.options].find(o => o.value && o.value !== "__custom");
    if (o) { sel.value = o.value; sel.dispatchEvent(new Event("change", { bubbles: true })); }
  });
  await w(300);
}

export default [
  {
    id: "QUO-01", module: "Quotes", title: "Create a quote with a product line",
    steps: ["Quotes → Create", "Pick the account", "Add a product line", "Save"], expected: "Quote saved with its line item and a total",
    async run(t) {
      await go(t.A, "quotes");
      t.state.quotes = await createViaForm(t.A, "quotes", "QA Quote", addLine);
      const q = await doc("quotes", t.state.quotes);
      t.check(!!q, "quote saved");
      t.check((q?.items ?? []).length > 0, "line item saved");
      t.check(/^QT-?\d+/i.test(q?.number ?? "") || !!q?.number, `quote numbered (${q?.number})`);
    },
  },
  {
    id: "QUO-02", module: "Quotes", title: "Quote preview",
    steps: ["Quote → Preview"], expected: "Printable quote with company, items and total",
    async run(t) {
      await act(t.A, { act: "docPreview", m: "quotes", id: t.state.quotes }); await w(1200);
      t.check(await modalOpen(t.A), "preview opens");
      const it = (await doc("quotes", t.state.quotes))?.items?.[0];
      const name = it?.name || (await doc("products", it?.productId))?.name || "QA Product";
      t.check((await text(t.A, "#modal")).includes(name), `item listed (${name})`);
      await closeModal(t.A);
    },
  },
  {
    id: "QUO-03", module: "Quotes", title: "Convert a quote into an invoice",
    steps: ["Quote → Convert to Invoice → Save"], expected: "Invoice created with the quote's items",
    async run(t) {
      const before = new Set((await rows("invoices")).map(r => r.id));
      await act(t.A, { act: "quoteToInvoice", id: t.state.quotes }); await w(1000);
      if (await t.A.$("#modal #saveRec")) { await t.A.click("#modal #saveRec"); await w(1500); }
      const inv = (await rows("invoices")).find(r => !before.has(r.id));
      t.check(!!inv, "invoice created");
      t.check((inv?.doc.items ?? []).length > 0, "items copied");
      t.state.invoiceFromQuote = inv?.id;
      await closeModal(t.A);
    },
  },
  {
    id: "PRO-01", module: "Proformas", title: "Create a proforma",
    steps: ["Proformas → Create", "Pick an account", "Add a line", "Save"], expected: "Proforma saved",
    async run(t) {
      await go(t.A, "proformas");
      t.state.proformas = await createViaForm(t.A, "proformas", "QA Proforma", async p => { await pickFirst(p, "#f_accountId"); await addLine(p); });
      t.check(!!t.state.proformas, "proforma saved");
    },
  },
  {
    id: "PRO-02", module: "Proformas", title: "Proforma without account or lead is refused",
    steps: ["Proformas → Create", "Leave account and lead empty", "Save"], expected: "\"Choose an account or a lead\"; nothing saved",
    async run(t) {
      const before = await count("proformas");
      await act(t.A, { act: "create", m: "proformas" }); await w(300);
      await setField(t.A, "#f_subject", "No account");
      await setField(t.A, "#f_accountId", ""); await setField(t.A, "#f_leadId", "");
      await t.A.click("#modal #saveRec"); await w(800);
      t.check((await count("proformas")) === before, "not saved");
      await closeModal(t.A);
    },
  },
  {
    id: "PRO-03", module: "Proformas", title: "Convert a proforma into an invoice",
    steps: ["Proforma → Convert to Invoice → Save"], expected: "Invoice created; proforma marked Converted",
    async run(t) {
      const i0 = await count("invoices");
      await act(t.A, { act: "proformaToInvoice", id: t.state.proformas }); await w(1000);
      if (await t.A.$("#modal #saveRec")) { await t.A.click("#modal #saveRec"); await w(2000); }
      t.check((await count("invoices")) === i0 + 1, "invoice created");
      t.check((await doc("proformas", t.state.proformas))?.status === "Converted", "proforma Converted");
      await closeModal(t.A);
    },
  },
  {
    id: "INV-01", module: "Invoices", title: "Create an invoice",
    steps: ["Invoices → Create", "Pick the account", "Add a line", "Save"], expected: "Invoice saved and numbered",
    async run(t) {
      await go(t.A, "invoices");
      t.state.invoices = await createViaForm(t.A, "invoices", "QA Invoice", addLine);
      const inv = await doc("invoices", t.state.invoices);
      t.check(!!inv && !!inv.number, `invoice saved (${inv?.number})`);
      t.check((inv?.items ?? []).length > 0, "line item saved");
    },
  },
  {
    id: "INV-02", module: "Invoices", title: "Record a part payment",
    steps: ["Invoice → Record payment → amount 100 → Save"], expected: "Payment listed; balance reduced; status Partially Paid",
    async run(t) {
      await act(t.A, { act: "recordPayment", id: t.state.invoices }); await w(600);
      await t.A.evaluate(() => { const i = document.querySelector("#modal input[type=number]"); if (i) { i.value = "100"; i.dispatchEvent(new Event("input", { bubbles: true })); } });
      await clickPrimaryInModal(t.A);
      const inv = await doc("invoices", t.state.invoices);
      t.check((inv?.payments ?? []).length === 1, "payment saved");
      await closeModal(t.A);
      await openRecord(t.A, "invoices", t.state.invoices);
      t.check(/partially paid/i.test(await text(t.A, "#content")), "shown as Partially Paid");
    },
  },
  {
    id: "INV-03", module: "Invoices", title: "Mark an invoice as paid",
    steps: ["Invoice → Mark as paid"], expected: "Balance paid off; status Paid",
    async run(t) {
      await act(t.A, { act: "markPaid", id: t.state.invoices }); await w(1500);
      const inv = await doc("invoices", t.state.invoices);
      t.check(inv?.status === "Paid", "status Paid");
      t.check((inv?.payments ?? []).length === 2, "remaining balance recorded as a payment");
    },
  },
  {
    id: "INV-04", module: "Invoices", title: "Invoice preview and PDF download",
    steps: ["Invoice → Preview", "Invoice → Download PDF"], expected: "Preview shows totals; a PDF file downloads",
    async run(t) {
      await act(t.A, { act: "docPreview", m: "invoices", id: t.state.invoices }); await w(1200);
      t.check(await modalOpen(t.A), "preview opens");
      await closeModal(t.A);
      const d0 = t.A.downloads.length;
      await act(t.A, { act: "docPdf", m: "invoices", id: t.state.invoices }); await w(4000);
      t.check(t.A.downloads.slice(d0).some(n => /\.pdf$/.test(n)), "PDF downloaded");
      await closeModal(t.A);
    },
  },
];
