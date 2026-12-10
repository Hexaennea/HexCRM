/**
 * Fluid interaction layer for HEX CRM, after Apple's "Designing Fluid
 * Interfaces" (see apple-design/SKILL.md).
 *
 * The CRM engine renders plain DOM and stays unchanged. This module watches
 * that DOM and adds motion and gestures on top of it:
 *
 *  - dialogs, menus, search results and toasts arrive and leave on springs,
 *    along the same path, anchored to the control that opened them
 *  - on phones, dialogs are bottom sheets you can drag down to dismiss
 *  - on narrow screens the sidebar is a drawer that tracks the finger 1:1,
 *    rubber-bands at its edge and projects flick momentum
 *  - a sliding highlight shows the current module in the sidebar
 *  - a kanban card lands where it was dropped and settles into its column
 *  - the top bar shows a scroll-edge shadow instead of a fixed divider
 *
 * Everything is interruptible: new motion starts from the on-screen value at
 * the current velocity. With "reduce motion" on, travel and scaling are
 * replaced by short cross-fades (handled in spring.ts).
 */
import { animate, set, current, stop, reset, prefersReducedMotion, SPRING_DEFAULT, SPRING_SNAPPY, SPRING_MOMENTUM } from "./spring";
import { VelocityTracker, project, rubberband, haptic } from "./gesture";

const q = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const mq = (query: string) => matchMedia(query);
const PHONE = mq("(max-width: 640px)");
const DRAWER = mq("(max-width: 820px)");

// ------------------------------------------------------------ shared helpers

/** Where the last press happened, so surfaces can grow out of their trigger. */
let lastPress = { x: 0, y: 0, t: -Infinity };
const recentPress = () => (performance.now() - lastPress.t < 800 ? lastPress : null);

/** Scroll positions inside dialogs, so a leaving dialog keeps its scroll. */
const scrollMemo = new WeakMap<Element, number>();

/** Layer for surfaces that are animating out after the engine removed them. */
let ghostLayer: HTMLElement;

/**
 * Turn a node the engine just removed into an inert "ghost" for its exit
 * animation. Ids are stripped so the engine's lookups (e.g. #menu, #emTo)
 * never find the ghost instead of the live element.
 */
function ghost<T extends HTMLElement>(node: T): T {
  node.removeAttribute("id");
  node.querySelectorAll("[id]").forEach(n => n.removeAttribute("id"));
  node.setAttribute("aria-hidden", "true");
  node.setAttribute("inert", "");
  node.dataset.ghost = "1";
  node.style.pointerEvents = "none";
  return node;
}

function restoreScroll(root: HTMLElement) {
  [root, ...root.querySelectorAll<HTMLElement>("*")].forEach(el => {
    const top = scrollMemo.get(el);
    if (top) el.scrollTop = top;
  });
}

// ------------------------------------------------------------ dialogs / sheets

/** Set by a sheet drag that ends in a dismiss, so the exit inherits its velocity. */
let pendingSheetExit: { velocity: number } | null = null;

function enterDialog(ov: HTMLElement) {
  const modal = q(".modal", ov);
  if (!modal) return;
  set(ov, { dim: 0 });
  animate(ov, { dim: 1 }, SPRING_DEFAULT);
  if (PHONE.matches) {
    set(modal, { y: modal.offsetHeight || innerHeight });
    animate(modal, { y: 0 }, SPRING_DEFAULT);
    attachSheetDrag(ov, modal);
    return;
  }
  const p = recentPress();
  const r = modal.getBoundingClientRect();
  modal.style.transformOrigin = p
    ? `${Math.round(p.x - r.left)}px ${Math.round(Math.min(p.y - r.top, r.height))}px`
    : "50% 0";
  set(modal, { scale: 0.94, opacity: 0 });
  animate(modal, { scale: 1, opacity: 1 }, SPRING_DEFAULT);
}

function exitDialog(ov: HTMLElement) {
  const modal = q(".modal", ov);
  ghostLayer.appendChild(ghost(ov));
  restoreScroll(ov);
  const anims: Promise<void>[] = [animate(ov, { dim: 0 }, PHONE.matches ? SPRING_DEFAULT : SPRING_SNAPPY)];
  if (modal) {
    if (PHONE.matches) {
      // leave the way it came: down, carrying the finger's speed if it was flicked
      const v = pendingSheetExit?.velocity ?? 0;
      anims.push(animate(modal, { y: modal.offsetHeight + 24 }, { ...SPRING_DEFAULT, velocity: { y: v } }));
    } else {
      anims.push(animate(modal, { scale: 0.96, opacity: 0 }, SPRING_SNAPPY));
    }
  }
  pendingSheetExit = null;
  Promise.all(anims).then(() => ov.remove());
}

/** A dialog replaced by another while open (wizard steps, confirm → next): keep the surface, refresh the content. */
function swapDialog(ov: HTMLElement) {
  const modal = q(".modal", ov);
  if (!modal) return;
  if (PHONE.matches) attachSheetDrag(ov, modal);
  set(modal, { opacity: 0.55, scale: 0.99 });
  animate(modal, { opacity: 1, scale: 1 }, SPRING_SNAPPY);
}

/** Phone bottom sheet: drag the header down to dismiss. */
function attachSheetDrag(ov: HTMLElement, modal: HTMLElement) {
  const handle = q(".mh", modal);
  if (!handle || handle.dataset.sheet) return;
  handle.dataset.sheet = "1";
  handle.addEventListener("pointerdown", down => {
    if (down.button !== 0 || (down.target as Element).closest("button, a, input, select, textarea, label")) return;
    const start = down.clientY;
    const base = current(modal, "y");
    const h = modal.offsetHeight;
    const vt = new VelocityTracker();
    let dragging = false;
    stop(modal); stop(ov); // grab it mid-flight

    const move = (e: PointerEvent) => {
      const dy = e.clientY - start;
      if (!dragging) {
        if (Math.abs(dy) < 6) return; // small hysteresis before committing to a drag
        dragging = true;
        handle.setPointerCapture(e.pointerId);
      }
      let y = base + dy;
      if (y < 0) y = rubberband(y, h); // can't pull a sheet above its resting place
      set(modal, { y });
      set(ov, { dim: 1 - Math.max(0, y) / h * 0.8 });
      vt.add(y);
    };
    const up = () => {
      const v = dragging ? vt.velocity() : 0;
      const y = current(modal, "y");
      if (dragging && y + project(v) > h * 0.45) {
        pendingSheetExit = { velocity: Math.max(0, v) };
        haptic();
        ov.click(); // the engine closes a dialog on a click on its backdrop
        return;
      }
      const opts = Math.abs(v) > 50 ? SPRING_MOMENTUM : SPRING_DEFAULT;
      animate(modal, { y: 0 }, { ...opts, velocity: { y: v } });
      animate(ov, { dim: 1 }, opts);
    };
    follow(down.pointerId, move, up);
  });
}

/**
 * Track one pointer until it lifts, wherever it goes: listening on the window
 * keeps the gesture alive after the pointer leaves a small grab area, before
 * pointer capture is taken (capture is only taken once a drag is certain, so
 * a plain tap still clicks what it landed on).
 */
function follow(id: number, move: (e: PointerEvent) => void, end: (e: PointerEvent) => void): () => void {
  const m = (e: PointerEvent) => { if (e.pointerId === id) move(e); };
  const u = (e: PointerEvent) => { if (e.pointerId === id) { off(); end(e); } };
  const off = () => {
    removeEventListener("pointermove", m);
    removeEventListener("pointerup", u);
    removeEventListener("pointercancel", u);
  };
  addEventListener("pointermove", m);
  addEventListener("pointerup", u);
  addEventListener("pointercancel", u);
  return off;
}

function watchDialogs() {
  const host = q("#modal")!;
  new MutationObserver(records => {
    const removed: HTMLElement[] = [];
    let added: HTMLElement | null = null;
    for (const r of records) {
      r.removedNodes.forEach(n => n instanceof HTMLElement && n.classList.contains("ov") && removed.push(n));
      r.addedNodes.forEach(n => { if (n instanceof HTMLElement && n.classList.contains("ov")) added = n; });
    }
    const live = added as HTMLElement | null;
    if (live && live.isConnected && removed.length) swapDialog(live);
    else if (live && live.isConnected) enterDialog(live);
    else if (removed.length) exitDialog(removed[removed.length - 1]);
  }).observe(host, { childList: true });

  // remember scroll positions inside dialogs (lost once the engine detaches them)
  document.addEventListener("scroll", e => {
    const t = e.target;
    if (t instanceof Element && t.closest("#modal")) {
      scrollMemo.set(t, t.scrollTop);
      if (t.classList.contains("mb")) t.previousElementSibling?.classList.toggle("scrolled", t.scrollTop > 2);
    }
  }, true);
}

// ------------------------------------------------------------ menus

function enterMenu(menu: HTMLElement) {
  const r = menu.getBoundingClientRect();
  const p = recentPress();
  const opensDown = !p || r.top >= p.y - 2;
  const ox = p ? Math.min(Math.max(p.x - r.left, 0), r.width) : 0;
  menu.style.transformOrigin = `${Math.round(ox)}px ${opensDown ? 0 : Math.round(r.height)}px`;
  set(menu, { scale: 0.92, opacity: 0, y: opensDown ? -6 : 6 });
  animate(menu, { scale: 1, opacity: 1, y: 0 }, SPRING_SNAPPY);
}

function exitMenu(menu: HTMLElement) {
  document.body.appendChild(ghost(menu));
  animate(menu, { scale: 0.96, opacity: 0 }, { damping: 1, response: 0.18 }).then(() => menu.remove());
}

function watchMenus() {
  new MutationObserver(records => {
    for (const r of records) {
      r.addedNodes.forEach(n => n instanceof HTMLElement && n.classList.contains("menu") && !n.dataset.ghost && enterMenu(n));
      r.removedNodes.forEach(n => n instanceof HTMLElement && n.classList.contains("menu") && !n.dataset.ghost && exitMenu(n));
    }
  }).observe(document.body, { childList: true });
}

// ------------------------------------------------------------ search results

function watchSearch() {
  const sres = q("#sres");
  if (!sres) return;
  sres.style.transformOrigin = "50% 0";
  let shown = !sres.hidden;
  new MutationObserver(() => {
    const now = !sres.hidden;
    if (now === shown) return;
    shown = now;
    if (now) {
      set(sres, { opacity: 0, y: -4, scale: 0.98 });
      animate(sres, { opacity: 1, y: 0, scale: 1 }, SPRING_SNAPPY);
    } else {
      const g = ghost(sres.cloneNode(true) as HTMLElement);
      g.hidden = false;
      g.classList.add("sres");
      sres.after(g);
      g.scrollTop = sres.scrollTop;
      animate(g, { opacity: 0, y: -4 }, SPRING_SNAPPY).then(() => g.remove());
    }
  }).observe(sres, { attributes: true, attributeFilter: ["hidden"] });
}

// ------------------------------------------------------------ toast

function watchToast() {
  const t = q("#toast");
  if (!t) return;
  let shown = !t.hidden;
  new MutationObserver(() => {
    const now = !t.hidden;
    if (now && !shown) {
      set(t, { y: 24, opacity: 0, scale: 0.96 });
      animate(t, { y: 0, opacity: 1, scale: 1 }, SPRING_DEFAULT);
      if (t.classList.contains("err")) haptic([10, 40, 10]);
    } else if (now && shown) {
      // a new message while one is showing: a small pulse, not a restart
      animate(t, { scale: 1 }, { ...SPRING_DEFAULT, velocity: { scale: 0.9 } });
    } else if (!now && shown) {
      const g = ghost(t.cloneNode(true) as HTMLElement);
      g.hidden = false;
      document.body.appendChild(g);
      animate(g, { y: 24, opacity: 0 }, SPRING_DEFAULT).then(() => g.remove());
    }
    shown = now;
  }).observe(t, { attributes: true, attributeFilter: ["hidden", "class"], childList: true, characterData: true, subtree: true });
}

// ------------------------------------------------------------ sidebar highlight + page changes

function watchNavigation() {
  const side = q(".side");
  const nav = q("#nav");
  const content = q("#content");
  if (!side || !nav || !content) return;

  const ind = document.createElement("div");
  ind.className = "navInd";
  ind.setAttribute("aria-hidden", "true");
  side.appendChild(ind);
  side.classList.add("fluidNav");

  let key: string | null = null;
  const place = (animated: boolean) => {
    const a = q<HTMLAnchorElement>("a.on", nav);
    if (!a) { animate(ind, { opacity: 0 }, { ...SPRING_SNAPPY, clearAtRest: false }); key = null; return; }
    ind.style.left = `${a.offsetLeft}px`;
    ind.style.width = `${a.offsetWidth}px`;
    ind.style.height = `${a.offsetHeight}px`;
    const next = a.dataset.go ?? "";
    if (animated && key !== null && next !== key) animate(ind, { y: a.offsetTop, opacity: 1 }, { ...SPRING_DEFAULT, clearAtRest: false });
    else if (next !== key || current(ind, "y") !== a.offsetTop) set(ind, { y: a.offsetTop, opacity: 1 });
    key = next;
  };
  new MutationObserver(() => place(true)).observe(nav, { childList: true });
  addEventListener("resize", () => place(false));
  place(false);

  // Content: a short settle when the view changes (module or record), never on ordinary re-renders.
  let view = "";
  new MutationObserver(() => {
    const sig = `${key}|${q("#content .dh h1")?.textContent ?? ""}|${q("#content .ph h1")?.textContent ?? ""}`;
    if (view && sig !== view) {
      set(content, { opacity: 0.4, y: 8 });
      animate(content, { opacity: 1, y: 0 }, SPRING_DEFAULT);
    }
    view = sig;
    landKanbanCard();
  }).observe(content, { childList: true });

  // scroll edge: a soft shadow under the top bar only while content is scrolled beneath it
  const top = q(".top");
  const edge = () => top?.classList.toggle("scrolled", content.scrollTop > 2);
  content.addEventListener("scroll", edge, { passive: true });
  new MutationObserver(edge).observe(content, { childList: true });
}

// ------------------------------------------------------------ kanban: land where dropped

let grab: { id: string; ox: number; oy: number } | null = null;
let landing: { id: string; x: number; y: number; t: number } | null = null;

function watchKanban() {
  document.addEventListener("dragstart", e => {
    const card = (e.target as Element).closest?.<HTMLElement>("[data-drag]");
    if (!card) return;
    const r = card.getBoundingClientRect();
    grab = { id: card.dataset.drag!, ox: e.clientX - r.left, oy: e.clientY - r.top };
  }, true);
  document.addEventListener("drop", e => {
    if (!grab || !(e.target as Element).closest?.("[data-drop]")) return;
    landing = { id: grab.id, x: e.clientX - grab.ox, y: e.clientY - grab.oy, t: performance.now() };
  }, true);
  document.addEventListener("dragend", () => { grab = null; }, true);
}

function landKanbanCard() {
  if (!landing || performance.now() - landing.t > 1500) return;
  const card = q(`#content [data-drag="${CSS.escape(landing.id)}"]`);
  if (!card) return;
  const r = card.getBoundingClientRect();
  set(card, { x: landing.x - r.left, y: landing.y - r.top, scale: 1.03 });
  animate(card, { x: 0, y: 0, scale: 1 }, SPRING_MOMENTUM); // it was thrown, so a little bounce
  landing = null;
}

// ------------------------------------------------------------ drawer (narrow screens)

function watchDrawer() {
  const app = q("#app");
  const side = q(".side");
  const scrim = q(".scrim");
  if (!app || !side || !scrim) return;

  const edge = document.createElement("div");
  edge.className = "edgeZone";
  edge.setAttribute("aria-hidden", "true");
  document.body.appendChild(edge);

  const W = () => side.offsetWidth || 240;
  let open = app.classList.contains("open");
  let known = false;   // spring state matches the screen
  let dragging = false;
  let handoff = 0;     // release velocity to hand to the next settle

  const ensure = (wasOpen: boolean) => {
    if (known) return;
    set(side, { x: wasOpen ? 0 : -W() });
    set(scrim, { opacity: wasOpen ? 1 : 0 });
    known = true;
  };
  const settle = (toOpen: boolean, v = 0) => {
    const w = W();
    const opts = Math.abs(v) > 50 ? SPRING_MOMENTUM : SPRING_DEFAULT;
    animate(side, { x: toOpen ? 0 : -w }, { ...opts, velocity: { x: v } });
    animate(scrim, { opacity: toOpen ? 1 : 0 }, { ...opts, velocity: { opacity: v / w } });
  };

  // The engine opens/closes the drawer by toggling .open (menu button, scrim, navigation).
  new MutationObserver(() => {
    const now = app.classList.contains("open");
    if (now === open) return;
    const was = open;
    open = now;
    if (!DRAWER.matches || dragging) return;
    ensure(was);
    settle(now, handoff);
    handoff = 0;
  }).observe(app, { attributes: true, attributeFilter: ["class"] });

  // Leaving the drawer layout: hand control back to the stylesheet.
  DRAWER.addEventListener("change", () => { reset(side); reset(scrim); known = false; });

  const startDrag = (down: PointerEvent, source: HTMLElement) => {
    if (!DRAWER.matches || down.button !== 0) return;
    ensure(open);
    const x0 = down.clientX, y0 = down.clientY;
    let base = 0;
    let decided = false;
    const vt = new VelocityTracker();

    const move = (e: PointerEvent) => {
      const dx = e.clientX - x0, dy = e.clientY - y0;
      if (!decided) {
        if (Math.hypot(dx, dy) < 10) return;  // hysteresis before choosing a direction
        decided = true;
        if (Math.abs(dy) > Math.abs(dx)) { off(); return; } // vertical: let the sidebar scroll
        dragging = true;
        stop(side); stop(scrim);             // grab it, even mid-animation
        base = current(side, "x") - dx;       // keep the grab offset: no jump on pickup
        source.setPointerCapture(e.pointerId);
      }
      const w = W();
      let x = base + dx;
      if (x > 0) x = rubberband(x, w);        // resist past fully open
      if (x < -w) x = -w;
      set(side, { x });
      set(scrim, { opacity: Math.min(1, Math.max(0, 1 + x / w)) });
      vt.add(x);
    };
    const up = () => {
      if (!dragging) return;
      dragging = false;
      const v = vt.velocity();
      const toOpen = current(side, "x") + project(v) > -W() / 2; // decide from where momentum is heading
      // the drag consumed this press: don't let it also click a nav link
      const swallow = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, { capture: true }), 300);
      if (toOpen !== open) { handoff = v; app.classList.toggle("open", toOpen); }
      else settle(toOpen, v);
    };
    const off = follow(down.pointerId, move, up);
  };

  side.addEventListener("pointerdown", e => { if (open) startDrag(e, side); });
  edge.addEventListener("pointerdown", e => startDrag(e, edge));
}

// ------------------------------------------------------------ install

let installed = false;

/** Attach the fluid layer to the DOM rendered by <CrmShell/>. Call once, after the engine starts. */
export function installFluid(): void {
  if (installed) return;
  installed = true;
  document.documentElement.classList.add("fluid");

  ghostLayer = document.createElement("div");
  ghostLayer.id = "fluidGhosts";
  q("#modal")!.before(ghostLayer); // ghosts paint beneath any dialog opening at the same time

  document.addEventListener("pointerdown", e => { lastPress = { x: e.clientX, y: e.clientY, t: performance.now() }; }, true);
  document.addEventListener("touchstart", () => {}, { passive: true }); // lets :active show on touch-down in iOS Safari

  watchDialogs();
  watchMenus();
  watchSearch();
  watchToast();
  watchNavigation();
  watchKanban();
  watchDrawer();

  if (prefersReducedMotion()) document.documentElement.classList.add("reduceMotion");
}
