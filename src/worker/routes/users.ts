import { Hono } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { hashPassword } from "../lib/crypto";
import { audit, fail, optPhone, parseBody, rateLimit, reqStr } from "../lib/util";
import { requireAdmin } from "../middleware";
import { passwordRule } from "./auth";

const users = new Hono<AppContext>();
users.use("*", requireAdmin);

const SELECT = `SELECT u.id, u.name, u.email, u.phone, u.is_active, u.last_login_at, u.created_at, r.name AS role
                  FROM users u JOIN roles r ON r.id = u.role_id`;

users.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(`${SELECT} ORDER BY u.is_active DESC, u.name`).all();
  return c.json({ users: results });
});

users.post("/", async (c) => {
  await rateLimit(c.env.DB, `usercreate:${c.get("user").id}`, 30, 3600);
  const b = await parseBody(c, z.object({
    name: reqStr(100), email: z.string().email().max(200).transform((s) => s.toLowerCase()),
    phone: optPhone, role: z.enum(["super_admin", "employee"]), password: passwordRule,
  }));
  const exists = await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(b.email).first();
  if (exists) return fail(409, "A user with this email already exists");
  const res = await c.env.DB.prepare(
    "INSERT INTO users (name, email, phone, password_hash, role_id) VALUES (?,?,?,?,(SELECT id FROM roles WHERE name = ?))",
  ).bind(b.name, b.email, b.phone, await hashPassword(b.password), b.role).run();
  const id = res.meta.last_row_id as number;
  await audit(c, "user.created", "user", id, { email: b.email, role: b.role });
  return c.json({ user: await c.env.DB.prepare(`${SELECT} WHERE u.id = ?`).bind(id).first() }, 201);
});

users.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const me = c.get("user");
  const b = await parseBody(c, z.object({
    name: reqStr(100), phone: optPhone, role: z.enum(["super_admin", "employee"]), is_active: z.boolean(),
  }));
  const target = await c.env.DB.prepare(`${SELECT} WHERE u.id = ?`).bind(id).first<{ role: string; is_active: number }>();
  if (!target) return fail(404, "User not found");
  if (id === me.id && (b.role !== "super_admin" || !b.is_active)) return fail(400, "You cannot demote or deactivate your own account");
  const losesAdmin = target.role === "super_admin" && target.is_active && (b.role !== "super_admin" || !b.is_active);
  if (losesAdmin) {
    const n = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id=u.role_id WHERE r.name='super_admin' AND u.is_active=1",
    ).first<{ n: number }>();
    if ((n?.n ?? 0) <= 1) return fail(400, "At least one active Super Admin is required");
  }
  const stmts = [
    c.env.DB.prepare("UPDATE users SET name=?, phone=?, role_id=(SELECT id FROM roles WHERE name=?), is_active=?, updated_at=? WHERE id=?")
      .bind(b.name, b.phone, b.role, b.is_active ? 1 : 0, new Date().toISOString(), id),
  ];
  if (!b.is_active) stmts.push(c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id));
  await c.env.DB.batch(stmts);
  await audit(c, "user.updated", "user", id, { role: b.role, is_active: b.is_active });
  return c.json({ user: await c.env.DB.prepare(`${SELECT} WHERE u.id = ?`).bind(id).first() });
});

users.post("/:id/reset-password", async (c) => {
  const id = Number(c.req.param("id"));
  const b = await parseBody(c, z.object({ password: passwordRule }));
  const exists = await c.env.DB.prepare("SELECT 1 FROM users WHERE id = ?").bind(id).first();
  if (!exists) return fail(404, "User not found");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password_hash=?, updated_at=? WHERE id=?").bind(await hashPassword(b.password), new Date().toISOString(), id),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
  ]);
  await audit(c, "user.password_reset", "user", id);
  return c.json({ ok: true });
});

export default users;
