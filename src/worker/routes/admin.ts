import { files } from "../lib/files";
import { Hono } from "hono";
import type { AppContext } from "../types";
import { audit, fail, likeTerm, pageParams, rateLimit } from "../lib/util";
import { requireAdmin } from "../middleware";
import { runDailyChecks, runReminders } from "../lib/reminders";
import { BACKUP_PREFIX, createBackup, isBackupName, listBackups } from "../lib/backup";

const admin = new Hono<AppContext>();
admin.use("*", requireAdmin);

admin.get("/audit", async (c) => {
  const { page, pageSize, offset } = pageParams(c);
  const where: string[] = []; const args: (string | number)[] = [];
  const action = c.req.query("action"); if (action) { where.push("a.action LIKE ? ESCAPE '\\'"); args.push(likeTerm(action).replace(/^%/, "").replace(/%$/, "%")); }
  const user = Number(c.req.query("user_id")); if (user) { where.push("a.user_id = ?"); args.push(user); }
  const entity = c.req.query("entity_type"); if (entity) { where.push("a.entity_type = ?"); args.push(entity); }
  const from = c.req.query("from"), to = c.req.query("to");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push("a.created_at >= ?"); args.push(`${from}T00:00:00`); }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push("a.created_at <= ?"); args.push(`${to}T23:59:59.999Z`); }
  const W = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, total, actions] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.ip, a.created_at, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ${W} ORDER BY a.id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_logs a ${W}`).bind(...args),
    c.env.DB.prepare("SELECT DISTINCT substr(action, 1, instr(action, '.') - 1) AS area FROM audit_logs WHERE instr(action, '.') > 0 ORDER BY area"),
  ]);
  return c.json({ entries: rows.results, total: (total.results[0] as any).n, page, pageSize, areas: (actions.results as any[]).map((r) => r.area) });
});

// Runs the reminder and daily checks immediately (the cron trigger does this every minute).
admin.post("/run-checks", async (c) => {
  await rateLimit(c.env.DB, `runchecks:${c.get("user").id}`, 30, 3600);
  const a = await runReminders(c.env);
  const b = await runDailyChecks(c.env, new Date(), true);
  return c.json({ ...a, ...b });
});

admin.get("/backups", async (c) => c.json({ backups: await listBackups(c.env) }));

admin.post("/backups", async (c) => {
  await rateLimit(c.env.DB, `backup:${c.get("user").id}`, 10, 3600);
  const r = await createBackup(c.env, "manual", c.get("user").name);
  await audit(c, "backup.created", "backup", null, { key: r.key, bytes: r.bytes });
  return c.json({ backup: { name: r.key.slice(BACKUP_PREFIX.length), size: r.bytes }, tables: r.tables }, 201);
});

admin.get("/backups/:name", async (c) => {
  const name = c.req.param("name");
  if (!isBackupName(name)) return fail(400, "Invalid backup name");
  const obj = await files(c.env.DB).get(`${BACKUP_PREFIX}${name}`);
  if (!obj) return fail(404, "Backup not found");
  await audit(c, "backup.downloaded", "backup", null, { name });
  return new Response(obj.body, { headers: { "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
});

export default admin;
