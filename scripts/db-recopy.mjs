// One-off switch-over helper for the per-module tables (migration 0005).
// Empties the new tables and copies every record again from the old public.records table,
// so changes made in the old app since the first copy are carried over. Run it right
// before deploying the app version that uses the new tables; public.records is left as it is.
// Usage: npm run db:recopy
import pg from "pg";

const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error("SUPABASE_DB_URL is missing. Add it to .env (see the comments there).");
  process.exit(1);
}
const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query("begin");
  const { rows } = await db.query("select * from private.copy_from_records(true)");
  const issues = (await db.query("select col, id, problem from private.copy_issues order by col, id")).rows;
  await db.query("commit");
  for (const r of rows) console.log(`  ${r.col.padEnd(12)} copied ${r.copied}${r.failed ? `, failed ${r.failed}` : ""}`);
  if (issues.length) {
    console.log("\nRecords that couldn't be copied (still in public.records):");
    for (const i of issues) console.log(`  ${i.col}/${i.id}: ${i.problem}`);
    process.exitCode = 1;
  } else console.log("\nAll records copied.");
} catch (e) {
  await db.query("rollback").catch(() => {});
  console.error(`Copy failed, nothing changed: ${e.message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
