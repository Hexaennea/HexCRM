// Applies supabase/migrations/*.sql to the database in SUPABASE_DB_URL, in
// name order, each once (recorded in private.migrations).
// Usage: npm run db:migrate
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error("SUPABASE_DB_URL is missing. Add it to .env (see the comments there).");
  process.exit(1);
}
const dir = path.resolve("supabase/migrations");
const files = fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort();

const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query("create schema if not exists private");
  await db.query("create table if not exists private.migrations (name text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await db.query("select name from private.migrations")).rows.map(r => r.name));
  for (const f of files) {
    if (done.has(f)) { console.log(`  ✓ ${f} (already applied)`); continue; }
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    await db.query("begin");
    try {
      await db.query(sql);
      await db.query("insert into private.migrations (name) values ($1)", [f]);
      await db.query("commit");
      console.log(`  ✓ ${f}`);
    } catch (e) {
      await db.query("rollback");
      console.error(`  ✗ ${f}: ${e.message}`);
      process.exitCode = 1;
      break;
    }
  }
} finally {
  await db.end();
}
