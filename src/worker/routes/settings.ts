import { Hono } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { audit, getSetting, parseBody } from "../lib/util";
import { emailConfigured } from "../lib/email";
import { requireAdmin } from "../middleware";

const settings = new Hono<AppContext>();

const schema = z.object({
  timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Unknown timezone (use a name like Asia/Kolkata)"),
  default_reminder_minutes: z.number().int().refine((n) => [15, 30, 60, 1440].includes(n), "Reminder must be 15, 30, 60 or 1440 minutes"),
  default_followup_duration: z.number().int().min(5).max(480),
  default_reminder_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM"),
  email_reminders: z.boolean(),
  overdue_alerts: z.boolean(),
});

async function read(c: import("hono").Context<AppContext>) {
  const db = c.env.DB;
  return {
    timezone: await getSetting(db, "timezone", "Asia/Kolkata"),
    default_reminder_minutes: Number(await getSetting(db, "default_reminder_minutes", "30")),
    default_followup_duration: Number(await getSetting(db, "default_followup_duration", "30")),
    default_reminder_time: await getSetting(db, "default_reminder_time", "09:00"),
    email_reminders: (await getSetting(db, "email_reminders", "1")) === "1",
    overdue_alerts: (await getSetting(db, "overdue_alerts", "1")) === "1",
    email_configured: emailConfigured(c.env),
  };
}

settings.get("/followups", async (c) => c.json(await read(c)));

settings.put("/followups", requireAdmin, async (c) => {
  const b = await parseBody(c, schema);
  const rows: [string, string][] = [
    ["timezone", b.timezone], ["default_reminder_minutes", String(b.default_reminder_minutes)], ["default_followup_duration", String(b.default_followup_duration)],
    ["default_reminder_time", b.default_reminder_time], ["email_reminders", b.email_reminders ? "1" : "0"], ["overdue_alerts", b.overdue_alerts ? "1" : "0"],
  ];
  const now = new Date().toISOString();
  await c.env.DB.batch(rows.map(([k, v]) => c.env.DB.prepare(
    "INSERT INTO business_settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").bind(k, v, now)));
  await audit(c, "settings.followups_updated", "settings", null, b);
  return c.json(await read(c));
});

export default settings;
