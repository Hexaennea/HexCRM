// Role permissions enforced by the database, live updates, password resets, removing people, sign-out.
import { USERS, api, signedInClient, newPage, signIn, text, w, go, act, closeModal, rows, doc, settings, anon, readDocs, put, del, accountAction } from "../lib.mjs";

const ownerOf = async col => (await rows(col)).find(r => r.doc.owner && r.doc.owner !== USERS.rep.name);

export default [
  {
    id: "SEC-01", module: "Security", title: "A Sales Rep only sees their own records",
    steps: ["Read leads, accounts and deals as QA Rep"], expected: "Only records owned by QA Rep come back",
    async run(t) {
      for (const col of ["leads", "accounts", "deals"]) {
        const data = await readDocs(t.clients.rep, col);
        const foreign = data.filter(r => r.doc.owner && r.doc.owner !== USERS.rep.name);
        t.check(foreign.length === 0, `${col}: no one else's records (${data.length} visible)`);
      }
      t.check((await readDocs(t.clients.rep, "leads")).some(r => r.id === t.state.repLead), "own lead visible");
    },
  },
  {
    id: "SEC-02", module: "Security", title: "A Sales Rep can't change or delete someone else's record",
    steps: ["As QA Rep, update and delete a lead owned by QA Admin"], expected: "Both refused; the lead is unchanged",
    async run(t) {
      const other = await ownerOf("leads");
      t.check(!!other, "an admin-owned lead exists");
      if (!other) return;
      t.check(!!(await put(t.clients.rep, "leads", other.id, { ...other.doc, fullName: "Hacked" })), "update refused");
      await del(t.clients.rep, "leads", other.id);
      const now = await doc("leads", other.id);
      t.check(!!now && now.fullName !== "Hacked", "lead unchanged and not deleted");
    },
  },
  {
    id: "SEC-03", module: "Security", title: "A Sales Rep can't put a record in someone else's name",
    steps: ["Open a new lead form as QA Rep", "As QA Rep, create a lead owned by QA Admin", "As QA Rep, change the owner of their own lead"], expected: "Form only offers the rep as owner; the database refuses both",
    async run(t) {
      await t.R.bringToFront(); await act(t.R, { act: "create", m: "leads" }); await w(400);
      const opts = await t.R.$$eval("#modal #f_owner option", os => os.map(o => o.textContent.trim())).catch(() => []);
      t.check(opts.length === 1 && opts[0] === USERS.rep.name, `owner choices: ${opts.join(", ")}`);
      await closeModal(t.R);
      t.check(!!(await put(t.clients.rep, "leads", "qa-sec-03", { fullName: "X", owner: USERS.admin.name })), "insert in someone else's name refused");
      const d = { id: "qa-sec-03b", fullName: "Mine QA", owner: USERS.rep.name };
      t.check(!(await put(t.clients.rep, "leads", d.id, d)), "own lead created");
      const upErr = await put(t.clients.rep, "leads", d.id, { ...d, owner: USERS.admin.name });
      t.check(!!upErr && (await doc("leads", d.id))?.owner === USERS.rep.name, "hand-over refused");
    },
  },
  {
    id: "SEC-04", module: "Security", title: "Only the Admin changes company settings",
    steps: ["As QA Rep, then as QA Manager, change the company name"], expected: "Both refused; company name unchanged",
    async run(t) {
      const s = await settings();
      for (const who of ["rep", "mgr"]) {
        await put(t.clients[who], "config", "settings", { ...s, company: "Hijacked" });
      }
      t.check((await settings())?.company === s.company, "company unchanged");
    },
  },
  {
    id: "SEC-05", module: "Security", title: "A Manager sees everyone's records but can't manage the team",
    steps: ["Read leads as QA Manager", "Call the add-teammate API as QA Manager and QA Rep"], expected: "All leads visible; team changes refused (403)",
    async run(t) {
      t.check((await readDocs(t.clients.mgr, "leads")).length === (await rows("leads")).length, "manager sees all leads");
      for (const who of ["mgr", "rep"]) {
        const r = await api(t.clients[who], "members", { name: "Nope", email: "hexigo.qa.extra@example.com", role: "Admin" });
        t.check(r.status === 403, `${who}: refused`);
      }
    },
  },
  {
    id: "SEC-06", module: "Live updates", title: "Changes appear on other screens without reloading",
    steps: ["Rep has Leads open", "Admin gives the rep a new lead"], expected: "Lead appears on the rep's screen within seconds",
    async run(t) {
      await t.R.bringToFront(); await go(t.R, "leads");
      const id = "qa-live-" + Date.now();
      t.check(!(await put(t.clients.admin, "leads", id, { fullName: "Live Update QA", owner: USERS.rep.name, status: "New" })), "admin saved the lead");
      let seen = false;
      for (let i = 0; i < 20 && !seen; i++) { await w(500); seen = (await text(t.R, "#content")).includes("Update QA"); }
      t.check(seen, "lead appeared live on the rep's screen");
    },
  },
  {
    id: "SEC-07", module: "Team", title: "Admin resets a teammate's password",
    steps: ["Admin → Reset password for QA Rep", "Rep signs in with the temporary password"], expected: "Rep's open page loses access; temporary password asks for a new one",
    async run(t) {
      const r = await api(t.clients.admin, "members/reset", { name: USERS.rep.name });
      t.check(r.status === 200 && !!r.body.password, "temporary password issued");
      const data = await readDocs(await signedInClient(USERS.rep.email, r.body.password), "leads");
      t.check(data.length === 0, "no data until a new password is chosen");
      const c = await api(await signedInClient(USERS.rep.email, r.body.password), "me/password", { current: r.body.password, next: USERS.rep.password });
      t.check(c.status === 204, "rep chooses a new password");
      t.clients.rep = await signedInClient(USERS.rep.email, USERS.rep.password);
    },
  },
  {
    id: "SEC-08", module: "Team", title: "Removing a teammate locks them out",
    steps: ["Admin adds an extra person", "Admin removes them", "They try to sign in"], expected: "Removed person can't sign in; Admin can't remove themself",
    async run(t) {
      const add = await api(t.clients.admin, "members", { name: "QA Extra", email: "hexigo.qa.extra@example.com", role: "Sales Rep", languages: ["English", "Tamil"], states: ["Tamil Nadu"] });
      t.check(add.status === 200, "extra person added");
      t.check((await api(t.clients.admin, "members/remove", { name: "QA Extra" })).status === 204, "removed");
      const { error } = await anon().auth.signInWithPassword({ email: "hexigo.qa.extra@example.com", password: add.body?.password ?? "" });
      t.check(!!error, "removed person can't sign in");
      t.check((await api(t.clients.admin, "members/remove", { name: USERS.admin.name })).status === 400, "admin can't remove themself");
      t.check(!(await settings())?.users?.includes("QA Extra"), "gone from the team list");
    },
  },
  {
    id: "SEC-09", module: "Sign-in", title: "Sign out",
    steps: ["Top bar → your name → Sign out"], expected: "Back on the sign-in screen; reload stays signed out",
    async run(t) {
      const p = await newPage(t.browser); await signIn(p, USERS.mgr);
      await accountAction(p, "out");
      await p.waitForSelector("#email", { timeout: 15000 }).catch(() => {}); await w(1000);
      t.check((await text(p)).includes("Welcome back"), "sign-in screen shown");
      await p.reload({ waitUntil: "load" }); await w(2500);
      t.check(!(await p.$("#nav [data-go]")), "still signed out after reload");
      await p.browserContext().close();
    },
  },
];
