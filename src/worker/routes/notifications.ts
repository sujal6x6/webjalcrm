import { Hono } from "hono";
import type { AppContext } from "../types";
import { fail, pageParams, parseBody } from "../lib/util";
import { z } from "zod";
import { NOTIFICATION_TYPES } from "../lib/notify";

const notifications = new Hono<AppContext>();

notifications.get("/", async (c) => {
  const me = c.get("user");
  const [list, unread] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT id, type, title, body, link, is_read, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50").bind(me.id),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0").bind(me.id),
  ]);
  return c.json({ notifications: list.results, unread: (unread.results[0] as any).n });
});

// Full history with filters (the bell only shows the latest 50).
notifications.get("/history", async (c) => {
  const me = c.get("user");
  const { page, pageSize, offset } = pageParams(c);
  const where = ["user_id = ?"]; const args: (string | number)[] = [me.id];
  if (c.req.query("unread") === "1") where.push("is_read = 0");
  const type = c.req.query("type"); if (type) { where.push("type = ?"); args.push(type); }
  const W = where.join(" AND ");
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT id, type, title, body, link, is_read, created_at FROM notifications WHERE ${W} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE ${W}`).bind(...args),
  ]);
  return c.json({ notifications: rows.results, total: (total.results[0] as any).n, page, pageSize });
});

notifications.get("/preferences", async (c) => {
  const me = c.get("user");
  const { results } = await c.env.DB.prepare("SELECT type, in_app, email FROM notification_preferences WHERE user_id = ?").bind(me.id).all<any>();
  const saved = new Map(results.map((r) => [r.type, r]));
  return c.json({
    master_email: !!me.notify_email,
    preferences: NOTIFICATION_TYPES.filter((t) => t.roles.includes(me.role)).map((t) => ({ type: t.type, label: t.label, description: t.description, emailable: t.emailable, in_app: saved.has(t.type) ? !!saved.get(t.type).in_app : true, email: t.emailable && (saved.has(t.type) ? !!saved.get(t.type).email : true) })),
  });
});

notifications.put("/preferences", async (c) => {
  const me = c.get("user");
  const b = await parseBody(c, z.object({ preferences: z.array(z.object({ type: z.string(), in_app: z.boolean(), email: z.boolean() })).max(30) }));
  const allowed = new Map(NOTIFICATION_TYPES.filter((t) => t.roles.includes(me.role)).map((t) => [t.type, t]));
  const rows = b.preferences.filter((p) => allowed.has(p.type));
  if (!rows.length) return fail(400, "No valid notification types given");
  await c.env.DB.batch(rows.map((p) => c.env.DB.prepare(
    "INSERT INTO notification_preferences (user_id, type, in_app, email) VALUES (?,?,?,?) ON CONFLICT(user_id, type) DO UPDATE SET in_app=excluded.in_app, email=excluded.email")
    .bind(me.id, p.type, p.in_app ? 1 : 0, allowed.get(p.type)!.emailable && p.email ? 1 : 0)));
  return c.json({ ok: true });
});

notifications.delete("/read", async (c) => {
  const r = await c.env.DB.prepare("DELETE FROM notifications WHERE user_id = ? AND is_read = 1").bind(c.get("user").id).run();
  return c.json({ deleted: r.meta.changes });
});

notifications.post("/read-all", async (c) => {
  await c.env.DB.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0").bind(c.get("user").id).run();
  return c.json({ ok: true });
});

notifications.post("/:id/read", async (c) => {
  const r = await c.env.DB.prepare("UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?").bind(Number(c.req.param("id")), c.get("user").id).run();
  if (!r.meta.changes) return fail(404, "Notification not found");
  return c.json({ ok: true });
});

export default notifications;
