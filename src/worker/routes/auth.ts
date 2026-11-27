import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { AppContext } from "../types";
import { DUMMY_HASH, hashPassword, randomToken, sha256Hex, timingSafeEqual, verifyPassword } from "../lib/crypto";
import { audit, clientIp, fail, optPhone, parseBody, rateLimit, reqStr } from "../lib/util";
import { requireAuth, SESSION_COOKIE, SESSION_DAYS } from "../middleware";

const COMMON = ["password", "qwerty", "123456789", "admin1234", "welcome1", "letmein", "iloveyou", "webjal123", "changeme", "abcd1234"];
export const passwordRule = z
  .string().min(10, "Password must be at least 10 characters").max(128)
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), "Password must include letters and numbers")
  .refine((p) => !COMMON.some((w) => p.toLowerCase().includes(w)), "That password is too easy to guess. Choose something less common");

const auth = new Hono<AppContext>();

async function startSession(c: import("hono").Context<AppContext>, userId: number) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(new Date().toISOString()),
    c.env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent) VALUES (?,?,?,?,?)")
      .bind(await sha256Hex(token), userId, expires, clientIp(c), (c.req.header("User-Agent") ?? "").slice(0, 200)),
    c.env.DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").bind(new Date().toISOString(), userId),
  ]);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "Lax", path: "/", maxAge: SESSION_DAYS * 86400,
    secure: c.env.APP_ENV === "production",
  });
}

auth.get("/setup-status", async (c) => {
  const r = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
  return c.json({ needsSetup: (r?.n ?? 0) === 0 });
});

// One-time creation of the first Super Admin. Protected by the SETUP_KEY secret so a stranger who
// finds a fresh deployment cannot claim it.
auth.post("/setup", async (c) => {
  await rateLimit(c.env.DB, `setup:${clientIp(c)}`, 10, 900);
  const body = await parseBody(c, z.object({
    setupKey: z.string().min(1), name: reqStr(100), email: z.string().email().max(200).transform((s) => s.toLowerCase()),
    password: passwordRule,
  }));
  if (!c.env.SETUP_KEY) return fail(403, "SETUP_KEY secret is not configured on the server");
  if (!timingSafeEqual(body.setupKey, c.env.SETUP_KEY)) return fail(403, "Setup key is incorrect");
  const hash = await hashPassword(body.password);
  // Atomic: only inserts while the users table is empty.
  const res = await c.env.DB.prepare(
    `INSERT INTO users (name, email, password_hash, role_id)
     SELECT ?1, ?2, ?3, (SELECT id FROM roles WHERE name = 'super_admin')
      WHERE NOT EXISTS (SELECT 1 FROM users)`,
  ).bind(body.name, body.email, hash).run();
  if (!res.meta.changes) return fail(409, "Setup has already been completed");
  const id = res.meta.last_row_id as number;
  await c.env.DB.prepare("INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip) VALUES (?,?,?,?,?)")
    .bind(id, "setup.admin_created", "user", id, clientIp(c)).run();
  await startSession(c, id);
  return c.json({ ok: true });
});

auth.post("/login", async (c) => {
  const body = await parseBody(c, z.object({ email: z.string().email().max(200).transform((s) => s.toLowerCase()), password: z.string().min(1).max(128) }));
  const ip = clientIp(c);
  await rateLimit(c.env.DB, `login-ip:${ip}`, 30, 900);
  await rateLimit(c.env.DB, `login:${body.email}`, 6, 900);
  const user = await c.env.DB.prepare(
    "SELECT id, password_hash, is_active FROM users WHERE email = ?",
  ).bind(body.email).first<{ id: number; password_hash: string; is_active: number }>();
  const ok = await verifyPassword(body.password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok || !user.is_active) {
    await c.env.DB.prepare("INSERT INTO audit_logs (user_id, action, details, ip) VALUES (?,?,?,?)")
      .bind(user?.id ?? null, "auth.login_failed", JSON.stringify({ email: body.email }), ip).run();
    return fail(401, "Incorrect email or password");
  }
  // Only failed attempts should count against an IP, or one office behind a shared address would lock itself out.
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM rate_limits WHERE key = ?").bind(`login:${body.email}`),
    c.env.DB.prepare("UPDATE rate_limits SET count = MAX(count - 1, 0) WHERE key = ?").bind(`login-ip:${ip}`),
  ]);
  await startSession(c, user.id);
  await c.env.DB.prepare("INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip) VALUES (?,?,?,?,?)")
    .bind(user.id, "auth.login", "user", user.id, ip).run();
  return c.json({ ok: true });
});

auth.post("/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

auth.get("/me", requireAuth, (c) => c.json({ user: c.get("user") }));

auth.get("/sessions", requireAuth, async (c) => {
  const me = c.get("user");
  const current = await sha256Hex(getCookie(c, SESSION_COOKIE)!);
  const { results } = await c.env.DB.prepare("SELECT rowid AS id, token_hash, ip, user_agent, created_at, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC").bind(me.id, new Date().toISOString()).all<any>();
  return c.json({ sessions: results.map(({ token_hash, ...s }) => ({ ...s, current: token_hash === current })) });
});

auth.post("/sessions/revoke-others", requireAuth, async (c) => {
  const me = c.get("user");
  const current = await sha256Hex(getCookie(c, SESSION_COOKIE)!);
  const r = await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").bind(me.id, current).run();
  await audit(c, "auth.sessions_revoked", "user", me.id, { count: r.meta.changes });
  return c.json({ revoked: r.meta.changes });
});

auth.patch("/profile", requireAuth, async (c) => {
  const me = c.get("user");
  const body = await parseBody(c, z.object({ name: reqStr(100), phone: optPhone, theme: z.enum(["light", "dark", "system"]), notify_email: z.boolean().optional() }));
  const notify = body.notify_email === undefined ? me.notify_email : body.notify_email ? 1 : 0;
  await c.env.DB.prepare("UPDATE users SET name=?, phone=?, theme=?, notify_email=?, updated_at=? WHERE id=?")
    .bind(body.name, body.phone, body.theme, notify, new Date().toISOString(), me.id).run();
  await audit(c, "user.profile_updated", "user", me.id);
  return c.json({ user: { ...me, name: body.name, phone: body.phone, theme: body.theme, notify_email: notify } });
});

auth.post("/change-password", requireAuth, async (c) => {
  const me = c.get("user");
  await rateLimit(c.env.DB, `pwchange:${me.id}`, 8, 900);
  const body = await parseBody(c, z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordRule }));
  const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(me.id).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(body.currentPassword, row.password_hash))) return fail(400, "Current password is incorrect");
  if (body.currentPassword === body.newPassword) return fail(400, "New password must be different from the current one");
  const token = getCookie(c, SESSION_COOKIE)!;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password_hash=?, updated_at=? WHERE id=?").bind(await hashPassword(body.newPassword), new Date().toISOString(), me.id),
    // sign out every other device
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").bind(me.id, await sha256Hex(token)),
  ]);
  await audit(c, "auth.password_changed", "user", me.id);
  return c.json({ ok: true });
});

export default auth;
