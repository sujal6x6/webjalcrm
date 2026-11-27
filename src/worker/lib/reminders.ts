import type { Env } from "../types";
import { addDays, getSetting, nowLocal, OPEN_STATUSES, zonedToUtc } from "./util";
import { adminIds, emailUsers, notifyAdmins, notifyUsers } from "./notify";

const fmtWhen = (d: string, t: string | null) => `${d}${t ? " " + t : ""}`;

/**
 * Runs every minute from the cron trigger.
 *  1. Sends each follow-up's reminder once, `reminder_minutes` before it is due.
 *     Follow-ups without a time are treated as due at `default_reminder_time` (09:00) on their date.
 *  2. Raises one overdue alert per follow-up.
 */
export async function runReminders(env: Env, now: Date = new Date()): Promise<{ reminders: number; overdue: number }> {
  const db = env.DB;
  const tz = await getSetting(db, "timezone", "Asia/Kolkata");
  const defaultTime = await getSetting(db, "default_reminder_time", "09:00");
  const emailOn = (await getSetting(db, "email_reminders", "1")) === "1";
  const overdueOn = (await getSetting(db, "overdue_alerts", "1")) === "1";
  const local = nowLocal(tz, now);
  const nowMs = now.getTime();

  const { results } = await db.prepare(
    `SELECT f.*, u.email AS assignee_email, u.notify_email
       FROM followups f LEFT JOIN users u ON u.id = f.assigned_to AND u.is_active = 1
      WHERE f.status IN ${OPEN_STATUSES} AND f.due_date BETWEEN ? AND ?`,
  ).bind(addDays(local.date, -7), addDays(local.date, 3)).all<any>();

  let reminders = 0, overdue = 0;
  for (const f of results) {
    const link = f.lead_id ? `/leads/${f.lead_id}` : `/clients/${f.client_id}`;
    const who = [f.contact_person, f.company_name].filter(Boolean).join(" · ");
    const recipients = f.assigned_to ? [f.assigned_to] : [];
    const dueMs = zonedToUtc(f.due_date, f.due_time ?? defaultTime, tz);

    // 1. Reminder
    if (f.reminder_minutes && !f.reminder_sent_at) {
      const fireAt = dueMs - f.reminder_minutes * 60000;
      if (nowMs >= fireAt) {
        const claimed = await db.prepare("UPDATE followups SET reminder_sent_at = ? WHERE id = ? AND reminder_sent_at IS NULL")
          .bind(now.toISOString(), f.id).run();
        const fresh = nowMs <= dueMs + 2 * 3600_000; // don't announce something that was due hours ago
        if (claimed.meta.changes && fresh) {
          const n = { type: "followup_reminder", title: `Reminder: ${f.title}`, body: `${fmtWhen(f.due_date, f.due_time)}${who ? " — " + who : ""}`, link, dedupe: `reminder:${f.id}:${f.due_date}:${f.due_time ?? ""}` };
          const sent = recipients.length ? await notifyUsers(db, recipients, n) : await notifyAdmins(db, n);
          reminders += sent.length;
          if (emailOn && sent.length) await emailUsers(env, sent, n, [n.body!, f.phone ? `Phone: ${f.phone}` : "", f.description ?? ""].filter(Boolean));
        }
      }
    }

    // 2. Overdue alert (once per follow-up date)
    const isOverdue = f.due_date < local.date || (f.due_date === local.date && f.due_time && f.due_time < local.time);
    if (overdueOn && isOverdue) {
      const n = { type: "followup_overdue", title: `Overdue: ${f.title}`, body: `Was due ${fmtWhen(f.due_date, f.due_time)}${who ? " — " + who : ""}`, link, dedupe: `overdue:${f.id}:${f.due_date}` };
      const sent = recipients.length ? await notifyUsers(db, recipients, n) : await notifyAdmins(db, n);
      overdue += sent.length;
      if (emailOn && sent.length) await emailUsers(env, sent, n, [n.body!]);
    }
  }
  return { reminders, overdue };
}

/**
 * Once-a-day style checks (safe to run often: every notification is de-duplicated per item and date).
 * Runs only after the business's "default reminder time" so digests don't arrive in the small hours.
 */
export async function runDailyChecks(env: Env, now: Date = new Date(), force = false) {
  const db = env.DB;
  const tz = await getSetting(db, "timezone", "Asia/Kolkata");
  const afterTime = await getSetting(db, "default_reminder_time", "09:00");
  const local = nowLocal(tz, now);
  if (!force && local.time < afterTime) return { digests: 0, deadlines: 0, invoices: 0 };
  const emailOn = (await getSetting(db, "email_reminders", "1")) === "1";
  const admins = await adminIds(db);
  let digests = 0, deadlines = 0, invoices = 0;

  // 1. Today's follow-ups, one digest per person
  const today = await db.prepare(`SELECT assigned_to, COUNT(*) n FROM followups WHERE status IN ${OPEN_STATUSES} AND due_date = ? AND assigned_to IS NOT NULL GROUP BY assigned_to`).bind(local.date).all<any>();
  for (const r of today.results) {
    digests += (await notifyUsers(db, [r.assigned_to], { type: "followup_today", title: `You have ${r.n} follow-up${r.n === 1 ? "" : "s"} today`, link: "/followups", dedupe: `today:${local.date}` })).length;
  }

  // 2. Project deadlines: 3 days ahead, and once when missed
  const soon = await db.prepare(`SELECT id, name, assigned_to, expected_completion_date AS d FROM projects WHERE status NOT IN ('completed','on_hold') AND expected_completion_date IS NOT NULL AND expected_completion_date <= ?`).bind(addDays(local.date, 3)).all<any>();
  for (const p of soon.results) {
    const late = p.d < local.date;
    const days = Math.round((Date.parse(p.d) - Date.parse(local.date)) / 86400000);
    const n = { type: "project_deadline", title: late ? `Past deadline: ${p.name}` : days === 0 ? `Due today: ${p.name}` : `Deadline in ${days} day${days === 1 ? "" : "s"}: ${p.name}`, body: `Expected completion ${p.d}`, link: `/projects/${p.id}`, dedupe: `${late ? "deadline-late" : "deadline"}:${p.id}:${p.d}` };
    const sent = await notifyUsers(db, [p.assigned_to, ...admins], n);
    deadlines += sent.length;
    if (emailOn && sent.length) await emailUsers(env, sent, n, [n.body]);
  }

  // 3. Invoices: due within 3 days, and overdue (pending payments)
  const inv = await db.prepare(`SELECT t.id, t.invoice_number, t.due_date AS d, t.balance, c.name FROM tax_invoices t JOIN clients c ON c.id = t.client_id WHERE t.status = 'issued' AND t.balance > 0 AND t.due_date IS NOT NULL AND t.due_date <= ?`).bind(addDays(local.date, 3)).all<any>();
  for (const i of inv.results) {
    const late = i.d < local.date;
    const amt = `₹${(i.balance / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const n = { type: late ? "invoice_overdue" : "invoice_due_soon", title: late ? `Overdue: ${i.invoice_number} (${i.name})` : `Due soon: ${i.invoice_number} (${i.name})`, body: `${amt} outstanding, due ${i.d}`, link: `/invoices/tax/${i.id}`, dedupe: `${late ? "inv-overdue" : "inv-soon"}:${i.id}:${i.d}` };
    const sent = await notifyUsers(db, admins, n);
    invoices += sent.length;
    if (emailOn && sent.length) await emailUsers(env, sent, n, [n.body]);
  }
  return { digests, deadlines, invoices };
}
