// End-to-end test runner for Hexigo CRM.
//
//   npm run test:e2e                 build, then run every case
//   npm run test:e2e -- AUTH SEC     run only cases whose id starts with these prefixes
//                                    (sign-in cases always run: the others need the test people)
//   KEEP_DATA=1 npm run test:e2e     leave the test data in Supabase afterwards
//   npm run test:e2e:watch           watch it happen in a visible browser (add SLOWMO=200 for slower)
//
// It drives the real app in a headless Chrome/Edge against the Supabase project in .env.
// It refuses to run if that project has any team member who isn't a test person.
// It never deletes CRM data: afterwards it removes only the QA test people, so records
// the tests created stay until someone deletes them by hand. Use an empty test project.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { BASE, PORT, OUT, TMP, w, launch, cleanup, realPeople, errToasts } from "./lib.mjs";

const files = fs.readdirSync(new URL("./cases", import.meta.url)).filter(f => f.endsWith(".mjs")).sort();
const ALL = [];
for (const f of files) ALL.push(...(await import(new URL("./cases/" + f, import.meta.url))).default);

const args = process.argv.slice(2);
if (args.includes("--watch")) process.env.HEADFUL = "1"; // visible browser, slowed down
const prefixes = args.filter(a => !a.startsWith("--")).map(s => s.toUpperCase());
const selected = prefixes.length ? ALL.filter(c => c.id.startsWith("AUTH") || prefixes.some(p => c.id.startsWith(p))) : ALL;

writeCatalog(ALL);

const people = await realPeople();
if (people.length) {
  console.error(`Refusing to run: this Supabase project has ${people.length} real team member(s). Point .env at an empty test project.`);
  process.exit(2);
}
if (!fs.existsSync("dist/server/index.js")) { console.error("Build first: npm run build"); process.exit(2); }

const server = spawn(process.execPath, ["dist/server/index.js"], { env: { ...process.env, PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", d => (serverLog += d));
server.stderr.on("data", d => (serverLog += d));
const results = [];
let browser;
try {
  await waitForServer();
  await cleanup();
  fs.rmSync(TMP, { recursive: true, force: true });
  browser = await launch();
  const t = { browser, state: {}, clients: {} };
  console.log(`Running ${selected.length} test cases against ${BASE}\n`);
  for (const c of selected) {
    const checks = [];
    t.check = (ok, what) => checks.push({ ok: !!ok, what });
    const started = Date.now();
    let error = null;
    try { await c.run(t); } catch (e) { error = e.message.split("\n")[0]; }
    const issues = [];
    for (const p of [t.A, t.R, t.M].filter(Boolean)) {
      issues.push(...p.issues.splice(0));
      issues.push(...(await errToasts(p).catch(() => [])).map(m => "error message: " + m));
    }
    const pass = !error && checks.every(k => k.ok) && checks.length > 0;
    results.push({ ...c, pass, checks, error, issues: [...new Set(issues)], ms: Date.now() - started });
    console.log(`${pass ? "PASS" : "FAIL"}  ${c.id.padEnd(8)} ${c.title}`);
    if (!pass) {
      for (const k of checks.filter(k => !k.ok)) console.log(`        ✗ ${k.what}`);
      if (error) console.log(`        ✗ error: ${error}`);
    }
    for (const i of new Set(issues)) console.log(`        ! ${i}`);
  }
} finally {
  await browser?.close().catch(() => {});
  if (!process.env.KEEP_DATA) await cleanup().catch(e => console.error("cleanup failed:", e.message));
  server.kill();
}
writeReport(results);
const failed = results.filter(r => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed. Report: ${path.relative(".", path.join(OUT, "latest.md"))}`);
process.exit(failed ? 1 : 0);

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE + "api/config")).ok) return; } catch {}
    await w(500);
  }
  throw new Error("The server didn't start:\n" + serverLog);
}

function writeCatalog(cases) {
  const lines = ["# Hexigo CRM: end-to-end test cases", "",
    "Generated from `tests/e2e/cases/*.mjs` by `npm run test:e2e`. Each case runs in a real browser against the Supabase project in `.env`.", ""];
  let mod = null;
  for (const c of cases) {
    if (c.module !== mod) { mod = c.module; lines.push(`## ${mod}`, "", "| ID | Test case | Steps | Expected result |", "|---|---|---|---|"); }
    lines.push(`| ${c.id} | ${c.title} | ${c.steps.map((s, i) => `${i + 1}. ${s}`).join("<br>")} | ${c.expected} |`);
    const next = cases[cases.indexOf(c) + 1];
    if (!next || next.module !== mod) lines.push("");
  }
  fs.writeFileSync(new URL("./TEST-CASES.md", import.meta.url), lines.join("\n"));
}

function writeReport(rs) {
  fs.mkdirSync(OUT, { recursive: true });
  const failed = rs.filter(r => !r.pass);
  const byModule = new Map();
  for (const r of rs) { const m = byModule.get(r.module) ?? { pass: 0, total: 0 }; m.total++; if (r.pass) m.pass++; byModule.set(r.module, m); }
  const lines = [`# Test results: ${new Date().toISOString().slice(0, 16).replace("T", " ")}`, "",
    `**${rs.length - failed.length} of ${rs.length} passed.**`, "",
    "| Module | Passed |", "|---|---|",
    ...[...byModule].map(([m, s]) => `| ${m} | ${s.pass}/${s.total}${s.pass === s.total ? "" : " ✗"} |`), "",
    "| ID | Test case | Result | Checks |", "|---|---|---|---|",
    ...rs.map(r => `| ${r.id} | ${r.title} | ${r.pass ? "Pass" : "**Fail**"} | ${r.checks.map(k => `${k.ok ? "✓" : "✗"} ${k.what}`).join("<br>")}${r.error ? `<br>✗ error: ${r.error}` : ""} |`)];
  const noisy = rs.filter(r => r.issues.length);
  if (noisy.length) lines.push("", "## Browser errors seen", "", ...noisy.flatMap(r => r.issues.map(i => `- ${r.id}: ${i}`)));
  fs.writeFileSync(path.join(OUT, "latest.md"), lines.join("\n") + "\n");
  fs.writeFileSync(path.join(OUT, "latest.json"), JSON.stringify(rs.map(({ run, ...r }) => r), null, 2));
}
