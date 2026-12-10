// Layout at phone, tablet, laptop and large-screen sizes.
import { w, go, act, closeModal, rows, newPage } from "../lib.mjs";

const SIZES = [[320, 640], [375, 812], [414, 896], [768, 1024], [1024, 768], [1366, 900], [1920, 1080], [2560, 1440]];

/** Layout problems on the current screen: sideways scroll, things off-screen, dialogs that don't fit. */
const measure = p => p.evaluate(() => {
  const vw = document.documentElement.clientWidth, vh = innerHeight, out = [];
  const sx = document.documentElement.scrollWidth - vw;
  if (sx > 1) out.push(`page scrolls sideways by ${sx}px`);
  const scroller = el => { const s = getComputedStyle(el); return /(auto|scroll|hidden)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1; };
  const hidden = el => {
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return true;
      if (a.classList.contains("side") && !document.getElementById("app").classList.contains("open") && vw <= 820) return true;
      if (a !== el && scroller(a)) return true;
    }
    return false;
  };
  let off = 0;
  for (const el of document.querySelectorAll("#app *, #modal *")) {
    const r = el.getBoundingClientRect();
    if (r.width && r.height && (r.right > vw + 1 || r.left < -1) && !hidden(el)) off++;
  }
  if (off) out.push(`${off} element(s) off-screen`);
  const md = document.querySelector("#modal:not([hidden]) .modal");
  if (md) { const r = md.getBoundingClientRect(); if (r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1) out.push("dialog doesn't fit"); }
  return out;
});

const sizeCase = ([W, H], i) => ({
  id: `RESP-${String(i + 1).padStart(2, "0")}`, module: "Responsive", title: `Every screen fits at ${W}×${H}`,
  steps: [`Window ${W}×${H}`, "Open every menu item, a record page, a record form, the kanban board and the calendar"],
  expected: "No sideways scrolling, nothing cut off, dialogs fit the window",
  async run(t) {
    const p = t.A;
    await p.bringToFront();
    await p.setViewport({ width: W, height: H }); await w(400);
    const views = await p.$$eval("#nav [data-go]", els => els.map(e => e.dataset.go));
    const deal = (await rows("deals"))[0]?.id;
    const screens = [
      ...views.map(v => [v, () => go(p, v)]),
      ["deal record", async () => { await go(p, "deals"); await p.evaluate(id => { const a = document.createElement("a"); a.dataset.open = `deals:${id}`; document.getElementById("content").appendChild(a); a.click(); a.remove(); }, deal); await w(600); }],
      ["lead form", async () => { await go(p, "leads"); await act(p, { act: "create", m: "leads" }); }, true],
      ["invoice form", async () => { await go(p, "invoices"); await act(p, { act: "create", m: "invoices" }); }, true],
      ["kanban", async () => { await go(p, "deals"); await act(p, { act: "dealMode", v: "kanban" }); }],
      ["calendar", async () => { await go(p, "activities"); await act(p, { act: "actTab", v: "calendar" }); }],
    ];
    for (const [name, open, modal] of screens) {
      await p.evaluate(() => document.getElementById("app").classList.remove("open"));
      await open(); await w(300);
      const probs = await measure(p);
      t.check(probs.length === 0, `${name}${probs.length ? ": " + probs.join(", ") : ""}`);
      if (modal) await closeModal(p);
    }
    if (W <= 820) {
      await p.evaluate(() => document.querySelector(".menuBtn")?.click()); await w(400);
      t.check(await p.evaluate(() => document.getElementById("app").classList.contains("open")), "☰ opens the menu drawer");
      await p.evaluate(() => document.getElementById("app").classList.remove("open"));
    }
    const s = await newPage(t.browser, { width: W, height: H });
    const sx = await s.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    t.check(sx <= 1, `sign-in screen fits${sx > 1 ? ` (scrolls ${sx}px)` : ""}`);
    await s.browserContext().close();
    await p.setViewport({ width: 1366, height: 900 });
  },
});

export default SIZES.map(sizeCase);
