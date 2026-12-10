/**
 * Sidebar hide/show on wide screens.
 *
 * The engine's `data-act="menu"` buttons toggle `#app.open`, which only means
 * something on narrow screens (the slide-in drawer). On wide screens this
 * module takes those clicks first and collapses the sidebar instead: the
 * "Hide menu" button in the sidebar closes it and the ☰ button in the top bar
 * toggles it. The choice is remembered.
 * Ctrl/⌘ + B toggles it from the keyboard.
 */
const KEY = "hex.sideCollapsed";
const WIDE = matchMedia("(min-width: 821px)");

let installed = false;

export function installSidebar(): void {
  if (installed) return;
  installed = true;
  const app = document.getElementById("app");
  if (!app) return;

  let saved = false;
  try { saved = localStorage.getItem(KEY) === "1"; } catch { /* storage unavailable */ }
  if (saved) app.classList.add("collapsed", "noAnim");
  requestAnimationFrame(() => requestAnimationFrame(() => app.classList.remove("noAnim")));
  sync(app);

  const toggle = (focusAfter: boolean) => {
    const collapsed = app.classList.toggle("collapsed");
    try { localStorage.setItem(KEY, collapsed ? "1" : "0"); } catch { /* ignore */ }
    sync(app);
    if (focusAfter) (app.querySelector<HTMLElement>(collapsed ? ".menuBtn" : ".sideClose"))?.focus();
  };

  // capture phase: runs before the engine's document-level click handler
  document.addEventListener("click", e => {
    if (!WIDE.matches) return;
    const btn = (e.target as Element | null)?.closest?.(".sideClose, .menuBtn");
    if (!btn) return;
    e.stopPropagation();
    e.preventDefault();
    toggle(e.detail === 0); // keyboard activation keeps focus on a visible control
  }, true);

  document.addEventListener("keydown", e => {
    if (!WIDE.matches || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "b") return;
    if ((e.target as HTMLElement | null)?.isContentEditable) return;
    e.preventDefault();
    toggle(false);
  });

  WIDE.addEventListener("change", () => sync(app));
}

/** Labels and hidden state follow the current mode. */
function sync(app: HTMLElement) {
  const side = app.querySelector<HTMLElement>(".side");
  const menuBtn = app.querySelector<HTMLElement>(".menuBtn");
  const wide = WIDE.matches;
  const collapsed = wide && app.classList.contains("collapsed");
  menuBtn?.setAttribute("aria-label", !wide ? "Open menu" : collapsed ? "Show menu" : "Hide menu");
  if (side) {
    if (collapsed) side.setAttribute("inert", ""); else side.removeAttribute("inert");
  }
}
