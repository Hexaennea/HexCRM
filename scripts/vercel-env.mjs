// Copies the settings the deployed app needs from .env to the linked Vercel project
// (Production), replacing any value already there. Values are never printed.
//
//   npm run vercel:env          (run `npx vercel link` once first)
//
import fs from "node:fs";
import { spawnSync } from "node:child_process";

const REQUIRED = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "SETUP_CODE"];
const OPTIONAL = ["APP_TIMEZONE", "SHEET_IMPORT_KEY"];
const TARGET = "production";

if (!fs.existsSync(".vercel/project.json")) {
  console.error("This folder isn't linked to a Vercel project yet. Run:  npx vercel link");
  process.exit(1);
}
const env = Object.fromEntries(
  fs.readFileSync(".env", "utf8").split(/\r?\n/)
    .map(l => /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l)).filter(Boolean)
    .map(m => [m[1], m[2].replace(/^(["'])(.*)\1$/, "$2")]),
);
const missing = REQUIRED.filter(k => !env[k]);
if (missing.length) { console.error(`Fill these in .env first: ${missing.join(", ")}`); process.exit(1); }

// arguments are fixed names; values go in through stdin, never on the command line
const vercel = (args, input) => spawnSync(`npx vercel ${args.join(" ")}`, { input, encoding: "utf8", shell: true });

let failed = 0;
for (const k of [...REQUIRED, ...OPTIONAL.filter(k => env[k])]) {
  vercel(["env", "rm", k, TARGET, "--yes"]); // fine if it wasn't there
  const r = vercel(["env", "add", k, TARGET], env[k]);
  if (r.status === 0) console.log(`✓ ${k}`);
  else { failed++; console.error(`✗ ${k}: ${(r.stderr || r.stdout || "").split("\n").find(l => /error|not|invalid/i.test(l))?.trim() || "failed"}`); }
}
if (failed) process.exit(1);
console.log(`\nDone. Deploy (or redeploy) so the site picks them up:  npm run deploy`);
