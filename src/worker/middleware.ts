import { createMiddleware } from "hono/factory";
import { getCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import type { AppContext, SessionUser } from "./types";
import { sha256Hex } from "./lib/crypto";

export const SESSION_COOKIE = "wj_session";
export const SESSION_DAYS = 7;

const buckets = new Map<string, { n: number; reset: number }>();
/** Coarse per-IP flood guard (per isolate). Real enforcement belongs in a Cloudflare WAF rate-limiting rule; see README. */
export const floodGuard = createMiddleware<AppContext>(async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") ?? "local"; const now = Date.now();
  let b = buckets.get(ip);
  if (!b || b.reset < now) { b = { n: 0, reset: now + 60_000 }; buckets.set(ip, b); if (buckets.size > 5000) buckets.clear(); }
  if (++b.n > 1500) throw new HTTPException(429, { message: "Too many requests. Slow down and try again in a minute.", res: Response.json({ error: "Too many requests. Slow down and try again in a minute." }, { status: 429, headers: { "Retry-After": "60" } }) });
  await next();
});

/** Reject oversized request bodies before parsing: 1 MB for JSON, 12 MB for file uploads. */
export const bodyLimit = createMiddleware<AppContext>(async (c, next) => {
  const len = Number(c.req.header("content-length") ?? 0);
  const multipart = (c.req.header("content-type") ?? "").startsWith("multipart/");
  if (len > (multipart ? 12 * 1024 * 1024 : 1024 * 1024)) throw new HTTPException(413, { message: "Request is too large" });
  await next();
});

export const securityHeaders = createMiddleware<AppContext>(async (c, next) => {
  await next();
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  c.header("Cross-Origin-Opener-Policy", "same-origin");
  if (c.env.APP_ENV === "production") c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "SAMEORIGIN"); // PDFs are previewed in a same-origin frame
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Cache-Control", "no-store");
});

/** CSRF defence in depth (cookies are also SameSite=Lax): mutating requests must come from our own origin. */
export const sameOrigin = createMiddleware<AppContext>(async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && c.env.APP_ENV === "production") {
    const origin = c.req.header("Origin");
    if (!origin || origin !== new URL(c.req.url).origin) throw new HTTPException(403, { message: "Cross-origin request blocked" });
  }
  await next();
});

export const requireAuth = createMiddleware<AppContext>(async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) throw new HTTPException(401, { message: "Please sign in" });
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.name, u.email, u.phone, u.theme, u.notify_email, u.is_active, r.name AS role, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id
      WHERE s.token_hash = ?`,
  ).bind(await sha256Hex(token)).first<SessionUser & { is_active: number; expires_at: string }>();
  if (!row || !row.is_active || row.expires_at < new Date().toISOString()) {
    throw new HTTPException(401, { message: "Your session has expired. Please sign in again" });
  }
  const { is_active: _a, expires_at: _e, ...user } = row;
  c.set("user", user);
  await next();
});

export const requireAdmin = createMiddleware<AppContext>(async (c, next) => {
  if (c.get("user").role !== "super_admin") throw new HTTPException(403, { message: "Only a Super Admin can do this" });
  await next();
});
