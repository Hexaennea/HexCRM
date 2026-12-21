import { memo, useEffect } from "react";
import { startCrm } from "@/legacy/crmEngine";
import { installFluid } from "@/ux/fluid";
import { installSidebar } from "@/ux/sidebar";

let started = false;

/**
 * The page skeleton from the original HEXAENNEA-CRM.html <body>, as JSX.
 * The CRM engine fills #nav, #content, #banner, #modal, #toast etc. after
 * mount, so this component renders once and never re-renders (memo, no
 * props or state). Do not add React state here: a re-render would wipe the
 * engine's DOM.
 */
export const CrmShell = memo(function CrmShell() {
  useEffect(() => {
    if (started) return; // engine wires document-level listeners; start it once
    started = true;
    startCrm();
    installFluid(); // motion, gestures and feedback on top of the engine's DOM
    installSidebar(); // hide/show the sidebar on wide screens
  }, []);

  return (
    <>
      <div className="app" id="app">
        <aside className="side">
          <div className="brand"></div>
          <nav className="nav" id="nav" aria-label="Modules"></nav>
          <button className="sideClose" data-act="menu" title="Hide menu (Ctrl+B)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 17l-5-5 5-5M18 17l-5-5 5-5" />
            </svg>
            <span>Hide menu</span>
          </button>
        </aside>
        <div className="scrim" data-act="menu"></div>
        <main className="main">
          <div className="top">
            <button className="iconBtn menuBtn" data-act="menu" aria-label="Open menu">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M3 6h18M3 12h18M3 18h18" />
              </svg>
            </button>
            <div className="search">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" />
              </svg>{" "}
              <input id="gsearch" placeholder="Search leads, contacts, deals…  ( / )" autoComplete="off" aria-label="Search all records" />
              <div className="sres" id="sres" hidden></div>
            </div>
            <div className="topR">
              <button className="btn pri" data-act="createMenu">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                <span>Create</span>
              </button>{" "}
              <button
                type="button"
                className="iconBtn notifBtn"
                id="notifBtn"
                data-act="notifMenu"
                aria-label="Notifications"
                aria-haspopup="menu"
                aria-expanded="false"
                title="Notifications"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />
                </svg>
                <span className="notifBadge" id="notifBadge" hidden>0</span>
              </button>
              <label className="who">
                <span>Working as</span>
                <select id="meSel" aria-label="Current user"></select>
              </label>
            </div>
          </div>
          <div id="banner"></div>
          <div className="content" id="content"></div>
        </main>
      </div>
      <div id="modal" hidden></div>
      <div id="toast" className="toast" hidden></div>
    </>
  );
});
