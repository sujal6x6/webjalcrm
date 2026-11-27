import type { Env } from "../types";
import { sendEmail } from "./email";

export interface NotificationInput { type: string; title: string; body?: string | null; link?: string | null; dedupe?: string | null }

/** Every notification type, who can receive it, and whether it can be emailed. Drives the preferences screen. */
export const NOTIFICATION_TYPES: { type: string; label: string; description: string; roles: ("super_admin" | "employee")[]; emailable: boolean }[] = [
  { type: "followup_reminder", label: "Follow-up reminders", description: "Shortly before a follow-up is due (15 min, 30 min, 1 hour or 1 day, as set on each follow-up).", roles: ["super_admin", "employee"], emailable: true },
  { type: "followup_today", label: "Today's follow-ups", description: "A morning summary of the follow-ups due today.", roles: ["super_admin", "employee"], emailable: false },
  { type: "followup_overdue", label: "Overdue follow-ups", description: "When a follow-up is missed.", roles: ["super_admin", "employee"], emailable: true },
  { type: "new_lead", label: "New leads", description: "When someone adds a lead.", roles: ["super_admin"], emailable: false },
  { type: "client_converted", label: "New client conversions", description: "When a lead becomes a client.", roles: ["super_admin"], emailable: false },
  { type: "project_assigned", label: "Project assignments", description: "When a project is assigned to you.", roles: ["super_admin", "employee"], emailable: false },
  { type: "project_deadline", label: "Project deadlines", description: "Three days before a project's deadline, and once if it's missed.", roles: ["super_admin", "employee"], emailable: true },
  { type: "project_completed", label: "Completed projects", description: "When a project is marked completed.", roles: ["super_admin"], emailable: false },
  { type: "invoice_due_soon", label: "Invoices due soon", description: "Unpaid invoices due within three days.", roles: ["super_admin"], emailable: true },
  { type: "invoice_overdue", label: "Overdue invoices & pending payments", description: "Unpaid invoices past their due date.", roles: ["super_admin"], emailable: true },
];

/** Creates in-app notifications, skipping users who turned that type off. `dedupe` makes each (user, key) fire once. */
export async function notifyUsers(db: D1Database, userIds: (number | null | undefined)[], n: NotificationInput): Promise<number[]> {
  let ids = [...new Set(userIds.filter((x): x is number => !!x))];
  if (!ids.length) return [];
  const off = await db.prepare(`SELECT user_id FROM notification_preferences WHERE type = ? AND in_app = 0 AND user_id IN (${ids.map(() => "?").join(",")})`).bind(n.type, ...ids).all<{ user_id: number }>();
  const muted = new Set(off.results.map((r) => r.user_id));
  ids = ids.filter((i) => !muted.has(i));
  if (!ids.length) return [];
  const res = await db.batch(ids.map((uid) =>
    db.prepare("INSERT OR IGNORE INTO notifications (user_id, type, title, body, link, dedupe_key) VALUES (?,?,?,?,?,?)")
      .bind(uid, n.type, n.title, n.body ?? null, n.link ?? null, n.dedupe ?? null)));
  return ids.filter((_, i) => res[i].meta.changes > 0);
}

export async function adminIds(db: D1Database): Promise<number[]> {
  const { results } = await db.prepare("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'super_admin' AND u.is_active = 1").all<{ id: number }>();
  return results.map((r) => r.id);
}

export async function notifyAdmins(db: D1Database, n: NotificationInput, exceptUserId?: number) {
  return notifyUsers(db, (await adminIds(db)).filter((id) => id !== exceptUserId), n);
}

/** Emails the given users about a notification, if email is configured and they haven't switched it off. */
export async function emailUsers(env: Env, userIds: number[], n: NotificationInput, lines: string[]) {
  const meta = NOTIFICATION_TYPES.find((t) => t.type === n.type);
  if (!meta?.emailable || !userIds.length) return;
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.email FROM users u LEFT JOIN notification_preferences p ON p.user_id = u.id AND p.type = ?
      WHERE u.is_active = 1 AND u.notify_email = 1 AND COALESCE(p.email, 1) = 1 AND u.id IN (${userIds.map(() => "?").join(",")})`,
  ).bind(n.type, ...userIds).all<{ id: number; email: string }>();
  for (const u of results) await sendEmail(env, u.email, n.title, lines, n.link ?? undefined);
}
