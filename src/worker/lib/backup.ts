import type { Env } from "../types";

const SKIP = new Set(["sessions", "rate_limits", "d1_migrations"]);
const PREFIX = "backups/";
const KEEP = 30;

/** Columns that can be written back on restore (generated columns like tax_invoices.balance are excluded). */
async function columnsOf(db: D1Database, table: string): Promise<string[]> {
  const info = await db.prepare(`PRAGMA table_xinfo("${table}")`).all<{ name: string; hidden: number }>();
  return info.results.filter((c) => c.hidden === 0).map((c) => c.name);
}

/** Dumps every business table to one gzipped JSON file in private R2. Contains password hashes: treat as secret. */
export async function createBackup(env: Env, trigger: "manual" | "scheduled", by: string): Promise<{ key: string; bytes: number; tables: Record<string, number> }> {
  const db = env.DB;
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all<{ name: string }>();
  const out: Record<string, unknown[]> = {}; const counts: Record<string, number> = {};
  for (const { name } of results) {
    if (SKIP.has(name)) continue;
    const cols = await columnsOf(db, name);
    const rows: unknown[] = [];
    for (let off = 0; ; off += 1000) {
      const page = await db.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(",")} FROM "${name}" ORDER BY rowid LIMIT 1000 OFFSET ${off}`).all();
      rows.push(...page.results);
      if (page.results.length < 1000) break;
    }
    out[name] = rows; counts[name] = rows.length;
  }
  const json = JSON.stringify({ version: 1, created_at: new Date().toISOString(), trigger, by, tables: out });
  const gz = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const key = `${PREFIX}webjal-backup-${stamp}.json.gz`;
  await env.FILES.put(key, gz, { httpMetadata: { contentType: "application/gzip" }, customMetadata: { trigger, by, tables: String(Object.keys(counts).length) } });
  // retention
  const list = await listBackups(env);
  for (const old of list.slice(KEEP)) await env.FILES.delete(old.key);
  return { key, bytes: gz.byteLength, tables: counts };
}

export async function listBackups(env: Env): Promise<{ key: string; name: string; size: number; created: string; trigger: string }[]> {
  const res = await env.FILES.list({ prefix: PREFIX, include: ["customMetadata"] });
  return res.objects.map((o) => ({ key: o.key, name: o.key.slice(PREFIX.length), size: o.size, created: o.uploaded.toISOString(), trigger: o.customMetadata?.trigger ?? "manual" })).sort((a, b) => b.created.localeCompare(a.created));
}

/** Daily automatic backup: runs from the cron trigger once per UTC day after 20:30 UTC (02:00 IST). */
export async function maybeScheduledBackup(env: Env, now = new Date()) {
  if (now.getUTCHours() < 20 || (now.getUTCHours() === 20 && now.getUTCMinutes() < 30)) return false;
  const today = now.toISOString().slice(0, 10);
  const have = (await listBackups(env)).some((b) => b.trigger === "scheduled" && b.created.startsWith(today));
  if (have) return false;
  await createBackup(env, "scheduled", "cron");
  return true;
}
export const isBackupName = (n: string) => /^webjal-backup-[\w.-]+\.json\.gz$/.test(n);
export const BACKUP_PREFIX = PREFIX;
