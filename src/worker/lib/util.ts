import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { AppContext } from "../types";

// ───────────── Input cleaning & shared zod fragments ─────────────
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
export const clean = (v: string | null | undefined): string | null => {
  if (v == null) return null;
  const s = v.replace(CONTROL, "").trim();
  return s === "" ? null : s;
};

export const optStr = (max = 200) =>
  z.string().max(max).nullish().transform((v) => clean(v));
export const reqStr = (max = 200) =>
  z.string().max(max).transform((v) => clean(v)).refine((v): v is string => v !== null, "Required");
export const optEmail = z
  .string().max(200).nullish()
  .transform((v) => clean(v)?.toLowerCase() ?? null)
  .refine((v) => v === null || z.string().email().safeParse(v).success, "Enter a valid email address");
export const optPhone = z
  .string().max(30).nullish()
  .transform((v) => clean(v))
  .refine((v) => v === null || /^[+()\-\s\d.]{6,30}$/.test(v), "Enter a valid phone number");
export const optUrl = z
  .string().max(300).nullish()
  .transform((v) => clean(v))
  .transform((v, ctx) => {
    if (v === null) return null;
    try {
      const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
      if (!u.hostname.includes(".")) throw new Error("bad");
      return u.toString().replace(/\/$/, "");
    } catch {
      ctx.addIssue({ code: "custom", message: "Enter a valid website URL" });
      return z.NEVER;
    }
  });
export const optDate = z
  .string().nullish()
  .transform((v) => clean(v))
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Use the YYYY-MM-DD date format");
export const optMoney = z.number().int().min(0).max(100_000_000_000).nullish().transform((v) => v ?? null); // paise
export const optId = z.number().int().positive().nullish().transform((v) => v ?? null);
export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const GSTIN_RE = /^(0[1-9]|[1-2]\d|3[0-8])[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const optGstin = z
  .string().max(20).nullish()
  .transform((v) => clean(v)?.toUpperCase() ?? null)
  .refine((v) => v === null || GSTIN_RE.test(v), "Enter a valid 15-character GSTIN");
export const optPin = z
  .string().max(10).nullish()
  .transform((v) => clean(v))
  .refine((v) => v === null || /^\d{6}$/.test(v), "PIN code must be 6 digits");

export async function parseBody<S extends z.ZodTypeAny>(c: Context, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: "Request body must be valid JSON" });
  }
  // Defence in depth: refuse absurd structures before any schema walks them (large arrays, deep nesting).
  const tooBig = (v: unknown, depth = 0): boolean => depth > 8 || (Array.isArray(v) ? v.length > 500 || v.some((x) => tooBig(x, depth + 1)) : v !== null && typeof v === "object" ? Object.values(v as object).some((x) => tooBig(x, depth + 1)) : false);
  if (tooBig(raw)) throw new HTTPException(400, { message: "That request is too large or too deeply nested", res: Response.json({ error: "That request is too large or too deeply nested" }, { status: 400 }) });
  const r = schema.safeParse(raw);
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const i of r.error.issues) fields[i.path.join(".") || "_"] ??= i.message;
    const first = Object.entries(fields)[0];
    throw new HTTPException(400, {
      message: first ? `${first[0] === "_" ? "" : first[0] + ": "}${first[1]}` : "Invalid request",
      res: Response.json({ error: first ? `${first[0] === "_" ? "" : first[0] + ": "}${first[1]}` : "Invalid request", fields }, { status: 400 }),
    });
  }
  return r.data;
}

export const fail = (status: 400 | 401 | 403 | 404 | 409 | 429, message: string): never => {
  throw new HTTPException(status, { message });
};

export const clientIp = (c: Context): string => c.req.header("CF-Connecting-IP") ?? "unknown";

// ───────────── Audit & activity ─────────────
export function auditStmt(
  c: Context<AppContext>, action: string, entityType: string | null, entityId: number | null, details?: unknown,
) {
  const user = c.get("user");
  return c.env.DB.prepare(
    "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip) VALUES (?,?,?,?,?,?)",
  ).bind(user?.id ?? null, action, entityType, entityId, details ? JSON.stringify(details) : null, clientIp(c));
}
export const audit = (c: Context<AppContext>, a: string, t: string | null, id: number | null, d?: unknown) =>
  auditStmt(c, a, t, id, d).run();

export function activityStmt(
  db: D1Database, entityType: string, entityId: number, type: string, title: string,
  description: string | null, userId: number | null,
) {
  return db.prepare(
    "INSERT INTO activities (entity_type, entity_id, type, title, description, user_id) VALUES (?,?,?,?,?,?)",
  ).bind(entityType, entityId, type, title, description, userId);
}

// ───────────── Settings, time & SQL helpers ─────────────
export async function getSetting(db: D1Database, key: string, fallback: string): Promise<string> {
  const r = await db.prepare("SELECT value FROM business_settings WHERE key = ?").bind(key).first<{ value: string }>();
  return r?.value ?? fallback;
}

/** Local calendar date (YYYY-MM-DD) in the given IANA timezone. */
export function todayIn(tz: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
/** Current UTC offset of a timezone in minutes (e.g. 330 for Asia/Kolkata). */
export function tzOffsetMinutes(tz: string, at: Date = new Date()): number {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const g = (t: string) => Number(p.find((x) => x.type === t)!.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  return Math.round((asUtc - at.getTime()) / 60000);
}
export const addDays = (date: string, n: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Escape % and _ so user input is matched literally in LIKE ... ESCAPE '\'.
 * D1 rejects LIKE patterns longer than 50 bytes ("pattern too complex"), so the term is cut to fit rather than erroring.
 */
export const likeTerm = (q: string): string => {
  let out = ""; let bytes = 2; // the surrounding % signs
  for (const ch of q.normalize("NFC")) {
    const piece = /[\\%_]/.test(ch) ? `\\${ch}` : ch;
    const n = new TextEncoder().encode(piece).length;
    if (bytes + n > 48) break;
    out += piece; bytes += n;
  }
  return `%${out}%`;
};

export function pageParams(c: Context) {
  const page = Math.max(1, Number(c.req.query("page")) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(c.req.query("pageSize")) || 20));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

// ───────────── Rate limiting (D1-backed fixed window) ─────────────
export async function rateLimit(db: D1Database, key: string, max: number, windowSec: number): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare(
    `INSERT INTO rate_limits (key, count, window_start) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN window_start < ?3 THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN window_start < ?3 THEN ?2 ELSE window_start END
     RETURNING count, window_start`,
  ).bind(key, now, now - windowSec).first<{ count: number; window_start: number }>();
  if (row && row.count > max) {
    const retry = Math.max(1, row.window_start + windowSec - now);
    throw new HTTPException(429, {
      message: `Too many attempts. Try again in ${Math.ceil(retry / 60)} minute(s).`,
      res: Response.json({ error: `Too many attempts. Try again in ${Math.ceil(retry / 60)} minute(s).` }, { status: 429, headers: { "Retry-After": String(retry) } }),
    });
  }
}

// ───────────── Follow-up time helpers (shared by API, dashboard and cron) ─────────────
export const OPEN_STATUSES = "('scheduled','pending','rescheduled')";

/** Current local date + HH:MM in the business timezone. */
export function nowLocal(tz: string, at: Date = new Date()): { date: string; time: string } {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return { date: todayIn(tz, at), time };
}

/** Converts a local date + time in `tz` to a UTC instant (ms). */
export function zonedToUtc(date: string, time: string, tz: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const naive = Date.UTC(y, m - 1, d, hh, mm);
  const first = naive - tzOffsetMinutes(tz, new Date(naive)) * 60000;
  return naive - tzOffsetMinutes(tz, new Date(first)) * 60000;
}

/** SQL fragments for follow-up buckets. `date`/`time` come from Intl (YYYY-MM-DD / HH:MM), never from user input. */
export function fuSql(date: string, time: string, a = "f") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw new Error("bad clock");
  const overdue = `(${a}.due_date < '${date}' OR (${a}.due_date = '${date}' AND ${a}.due_time IS NOT NULL AND ${a}.due_time < '${time}'))`;
  return {
    open: `${a}.status IN ${OPEN_STATUSES}`,
    overdue,
    today: `(${a}.due_date = '${date}' AND NOT ${overdue})`,
    upcoming: `${a}.due_date > '${date}'`,
  };
}
