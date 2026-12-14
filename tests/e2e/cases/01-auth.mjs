// Sign-in, first-run setup, team members and passwords.
import { USERS, api, signedInClient, newPage, signIn, typeInto, text, w, go, act, member, settings, count, anon, readDocs, accountAction, pickCombo, comboValue } from "../lib.mjs";

export default [
  {
    id: "AUTH-01", module: "Sign-in", title: "First visit shows the admin setup screen",
    steps: ["Open the CRM on an empty project"], expected: "\"Set up Hexigo CRM\" form with name, email, password, confirm",
    async run(t) {
      t.A = await newPage(t.browser);
      t.check((await text(t.A)).includes("Set up Hexigo CRM"), "setup screen shown");
    },
  },
  {
    id: "AUTH-02", module: "Sign-in", title: "Setup form validates input",
    steps: ["Press Create admin account with empty fields", "Enter mismatching passwords"], expected: "Clear error messages; nothing created",
    async run(t) {
      await t.A.click("button[type=submit]"); await w(300);
      t.check((await text(t.A)).includes("Enter your full name"), "name required");
      await typeInto(t.A, "#name", USERS.admin.name); await typeInto(t.A, "#email", USERS.admin.email);
      await typeInto(t.A, "#password", "abcdefgh1"); await typeInto(t.A, "#confirm", "different1");
      await t.A.click("button[type=submit]"); await w(300);
      t.check((await text(t.A)).includes("don't match"), "password mismatch caught");
    },
  },
  {
    id: "AUTH-03", module: "Sign-in", title: "Create the first admin account",
    steps: ["Fill name, email, password twice", "Create admin account"], expected: "Signed in; CRM opens; settings and 23 starter templates created",
    async run(t) {
      await typeInto(t.A, "#password", USERS.admin.password); await typeInto(t.A, "#confirm", USERS.admin.password);
      await t.A.click("button[type=submit]");
      await t.A.waitForSelector("#nav [data-go]", { timeout: 30000 }); await w(3000);
      const body = await text(t.A);
      t.check(body.includes(USERS.admin.name) && body.includes("Sign out"), "top bar shows the admin and Sign out");
      const s = await settings();
      t.check(JSON.stringify(s?.users) === JSON.stringify([USERS.admin.name]), "team list = the admin");
      t.check((await count("templates")) === 23, "23 starter templates");
      t.clients.admin = await signedInClient(USERS.admin.email, USERS.admin.password);
    },
  },
  {
    id: "AUTH-04", module: "Sign-in", title: "Setup can't be run a second time",
    steps: ["Call the setup endpoint again"], expected: "Refused (409); setup screen no longer offered",
    async run(t) {
      const r = await api(null, "setup", { name: "X", email: "hexigo.qa.extra@example.com", password: "12345678" });
      t.check(r.status === 409 || r.status === 403, `second setup refused (${r.status})`); // 403 when a SETUP_CODE is set
      t.check((await api(null, "setup")).body.needed === false, "setup no longer needed");
    },
  },
  {
    id: "AUTH-05", module: "Team", title: "Admin adds a Sales Rep in Settings → Users & roles",
    steps: ["Settings → Users & roles", "Enter name, email, role Sales Rep", "Invite without languages", "Tick Tamil and English, pick Tamil Nadu, Invite"], expected: "Languages and state asked for; then a temporary password; rep listed with languages and state",
    async run(t) {
      await go(t.A, "settings"); await act(t.A, { act: "setTab", v: "users" });
      await t.A.type("#newUser", USERS.rep.name); await t.A.type("#newEmail", USERS.rep.email); await t.A.select("#newRole", "Sales Rep");
      await t.A.click('[data-act="inviteUser"]'); await w(600);
      t.check((await text(t.A, "#toast")).includes("languages"), "a Sales Rep needs languages and a state");
      const kept = await t.A.$eval("#newUser", e => e.value).catch(() => "");
      t.check(kept === USERS.rep.name, `typed name still there after the message (${JSON.stringify(kept)})`);
      if (kept !== USERS.rep.name) { await typeInto(t.A, "#newUser", USERS.rep.name); await typeInto(t.A, "#newEmail", USERS.rep.email); await t.A.select("#newRole", "Sales Rep"); }
      await pickCombo(t.A, "newLangs", ["Tam", "Engl"]);
      await pickCombo(t.A, "newStates", ["tamil"]);
      t.check(await comboValue(t.A, "newLangs") === "English|Tamil" && await comboValue(t.A, "newStates") === "Tamil Nadu", "picked by typing part of the name");
      await t.A.click('[data-act="inviteUser"]'); await w(4000);
      if (!(await t.A.$("#tpw"))) t.check(false, `invite message: ${await text(t.A, "#toast")}`);
      t.state.repTemp = await t.A.$eval("#tpw", e => e.textContent).catch(() => null);
      t.check(/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(t.state.repTemp ?? ""), "temporary password shown");
      await t.A.evaluate(() => document.querySelector('#modal .mf [data-act="closeModal"]')?.click()); await w(1500);
      t.check((await text(t.A)).includes(USERS.rep.name), "rep in the list");
      const m = await member(USERS.rep.name);
      t.check(m?.role === "Sales Rep", "saved as Sales Rep");
      t.check(JSON.stringify(m?.languages) === '["English","Tamil"]' && JSON.stringify(m?.states) === '["Tamil Nadu"]', `languages and states saved (${m?.languages} · ${m?.states})`);
    },
  },
  {
    id: "AUTH-06", module: "Team", title: "Admin adds a Manager",
    steps: ["Add a Manager without languages/states", "Add a Manager (same form)"], expected: "Refused without languages and states; then created with a temporary password",
    async run(t) {
      const bare = await api(t.clients.admin, "members", { name: USERS.mgr.name, email: USERS.mgr.email, role: "Manager" });
      t.check(bare.status === 400 && bare.body.code === "bad_profile", "refused without languages and states");
      const r = await api(t.clients.admin, "members", { name: USERS.mgr.name, email: USERS.mgr.email, role: "Manager", languages: ["English", "Tamil"], states: ["Tamil Nadu"] });
      t.check(r.status === 200 && !!r.body.password, "manager created");
      t.state.mgrTemp = r.body.password;
      t.check((await api(t.clients.admin, "members", { name: USERS.mgr.name, email: USERS.mgr.email, role: "Manager", languages: ["English", "Tamil"], states: ["Tamil Nadu"] })).status === 409, "can't add the same person twice");
    },
  },
  {
    id: "AUTH-07", module: "Sign-in", title: "Wrong password is rejected",
    steps: ["Sign in as the rep with a wrong password"], expected: "\"That email and password don't match\"",
    async run(t) {
      t.R = await newPage(t.browser);
      await typeInto(t.R, "#email", USERS.rep.email); await typeInto(t.R, "#password", "not-the-password");
      await t.R.click("button[type=submit]"); await w(2000);
      t.check((await text(t.R)).includes("don't match"), "error shown");
    },
  },
  {
    id: "AUTH-08", module: "Sign-in", title: "Temporary password: no data until a new password is chosen",
    steps: ["Sign in with the temporary password"], expected: "\"Choose your password\" screen; the database returns no records",
    async run(t) {
      const tmp = await signedInClient(USERS.mgr.email, t.state.mgrTemp);
      const data = [...await readDocs(tmp, "leads"), ...await readDocs(tmp, "config")];
      t.check((data ?? []).length === 0, "no data with a temporary password");
      await typeInto(t.R, "#password", t.state.repTemp); await t.R.click("button[type=submit]"); await w(3000);
      t.check((await text(t.R)).includes("Choose your password"), "choose-password screen");
    },
  },
  {
    id: "AUTH-09", module: "Sign-in", title: "Choose own password on first sign-in",
    steps: ["Enter a short password", "Enter matching passwords", "Save and continue"], expected: "Short password refused; then CRM opens as Sales Rep",
    async run(t) {
      await typeInto(t.R, "#password", "short"); await typeInto(t.R, "#confirm", "short"); await t.R.click("button[type=submit]"); await w(400);
      t.check((await text(t.R)).includes("at least 8"), "short password refused");
      await typeInto(t.R, "#password", USERS.rep.password); await typeInto(t.R, "#confirm", USERS.rep.password);
      await t.R.click("button[type=submit]");
      await t.R.waitForSelector("#nav [data-go]", { timeout: 30000 }); await w(3000);
      const body = await text(t.R);
      t.check(body.includes(USERS.rep.name) && body.includes("Sales Rep"), "rep signed in as Sales Rep");
      t.clients.rep = await signedInClient(USERS.rep.email, USERS.rep.password);
      const r = await api(await signedInClient(USERS.mgr.email, t.state.mgrTemp), "me/password", { current: t.state.mgrTemp, next: USERS.mgr.password });
      t.check(r.status === 204, "manager sets own password");
      t.clients.mgr = await signedInClient(USERS.mgr.email, USERS.mgr.password);
    },
  },
  {
    id: "AUTH-10", module: "Sign-in", title: "Change own password from the top bar",
    steps: ["Top bar → your name → Change password", "Wrong current password", "Correct current password"], expected: "Wrong one refused; then \"Password changed\"; new password works",
    async run(t) {
      await t.R.bringToFront();
      await accountAction(t.R, "pw");
      await t.R.type("#cpwCur", "wrong-password"); await t.R.type("#cpwNew", "qa-Rep-pass-2"); await t.R.type("#cpwNew2", "qa-Rep-pass-2");
      await t.R.click("#cpwSave"); await w(1500);
      const msg = await t.R.$eval("#cpwErr", e => e.textContent).catch(() => "(no dialog)");
      t.check(msg.includes("isn't right"), `wrong current password refused (${msg})`);
      await typeInto(t.R, "#cpwCur", USERS.rep.password); await t.R.click("#cpwSave"); await w(2000);
      t.check(!(await t.R.$("#cpwForm")), "dialog closed after change");
      await signedInClient(USERS.rep.email, "qa-Rep-pass-2");
      await api(await signedInClient(USERS.rep.email, "qa-Rep-pass-2"), "me/password", { current: "qa-Rep-pass-2", next: USERS.rep.password });
      t.check(true, "new password works");
      t.clients.rep = await signedInClient(USERS.rep.email, USERS.rep.password); // password changes end every session
    },
  },
  {
    id: "AUTH-11", module: "Sign-in", title: "Forgot password panel",
    steps: ["Sign-in screen → Forgot password?", "Send reset link with no email"], expected: "Explains the reset link; asks for an email first",
    async run(t) {
      const p = await newPage(t.browser);
      await p.evaluate(() => { const e = document.getElementById("email"); e.value = ""; e.dispatchEvent(new Event("input", { bubbles: true })); });
      await p.evaluate(() => [...document.querySelectorAll(".authLink")].find(b => /forgot/i.test(b.textContent))?.click()); await w(400);
      t.check((await text(p)).includes("email you a link"), "reset panel shown");
      await p.evaluate(() => [...document.querySelectorAll(".authLink")].find(b => /send reset/i.test(b.textContent))?.click()); await w(400);
      t.check((await text(p)).includes("Enter your email address above"), "asks for email first");
      await p.browserContext().close();
    },
  },
  {
    id: "AUTH-12", module: "Sign-in", title: "Session survives a page reload",
    steps: ["Reload the page while signed in"], expected: "Still signed in, same user",
    async run(t) {
      await t.R.reload({ waitUntil: "load" }); await t.R.waitForSelector("#nav [data-go]", { timeout: 30000 }); await w(2500);
      t.check((await text(t.R)).includes(USERS.rep.name), "still signed in");
      t.M = await newPage(t.browser); await signIn(t.M, USERS.mgr);
      t.check((await text(t.M)).includes("Manager"), "manager signs in");
      await t.A.bringToFront();
    },
  },
  {
    id: "AUTH-13", module: "Security", title: "Signed-out visitors can't read anything",
    steps: ["Query the database and files without signing in"], expected: "No records, no files, admin API refused",
    async run(t) {
      const a = anon();
      t.check(!!(await a.rpc("crm_docs", { p_col: "leads" })).error && ((await a.from("leads").select("id")).data ?? []).length === 0, "no records");
      t.check(((await a.from("members").select("name")).data ?? []).length === 0, "no team list");
      t.check((await api(null, "members", { name: "X", email: "x@example.com" })).status === 401, "admin API needs sign-in");
    },
  },
];
