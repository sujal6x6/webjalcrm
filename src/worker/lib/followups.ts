import type { Context } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { activityStmt, auditStmt, getSetting, optDate, optId, optStr, PRIORITIES, reqStr, fail } from "./util";

export const FOLLOWUP_TYPES = ["phone_call", "whatsapp", "email", "meeting", "website_discussion", "payment_reminder", "proposal_discussion", "general"] as const;

export const followupSchema = z.object({
  title: reqStr(150),
  description: optStr(2000),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD date format"),
  due_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use the HH:MM time format").nullish().transform((v) => v ?? null),
  type: z.enum(FOLLOWUP_TYPES).default("general"),
  priority: z.enum(PRIORITIES).default("medium"),
  assigned_to: optId,
  reminder_minutes: z.number().int().refine((n) => [15, 30, 60, 1440].includes(n), "Reminder must be 15, 30, 60 or 1440 minutes").nullish().transform((v) => v ?? null),
  notes: optStr(2000),
});
export type FollowupInput = z.output<typeof followupSchema>;

/** Insert a follow-up for a lead or client, with activity + audit entries, in one batch. */
export async function createFollowup(
  c: Context<AppContext>,
  target: { lead_id: number } | { client_id: number },
  contact: { contact_person: string | null; company_name: string | null; phone: string | null },
  input: FollowupInput,
): Promise<number> {
  const db = c.env.DB;
  const me = c.get("user");
  const assignee = me.role === "employee" ? me.id : input.assigned_to ?? me.id;
  const reminder = input.reminder_minutes ?? Number(await getSetting(db, "default_reminder_minutes", "30"));
  const duration = Number(await getSetting(db, "default_followup_duration", "30"));
  const leadId = "lead_id" in target ? target.lead_id : null;
  const clientId = "client_id" in target ? target.client_id : null;
  const res = await db.prepare(
    `INSERT INTO followups (lead_id, client_id, contact_person, company_name, phone, title, description, due_date, due_time,
       duration_minutes, type, priority, assigned_to, reminder_minutes, notes, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(leadId, clientId, contact.contact_person, contact.company_name, contact.phone, input.title, input.description,
    input.due_date, input.due_time, duration, input.type, input.priority, assignee, reminder, input.notes, me.id).run();
  const id = res.meta.last_row_id as number;
  const entity = leadId ? ["lead", leadId] as const : ["client", clientId!] as const;
  await db.batch([
    activityStmt(db, entity[0], entity[1], "followup_scheduled", `Follow-up scheduled: ${input.title}`,
      `${input.due_date}${input.due_time ? " " + input.due_time : ""}`, me.id),
    auditStmt(c, "followup.created", "followup", id, { target: entity, due: input.due_date }),
  ]);
  return id;
}

/** Keeps the lead's "Next follow-up date" field and its linked follow-up record in step. */
export async function syncLeadFollowup(
  c: Context<AppContext>, lead: { id: number; name: string; business_name: string | null; phone: string | null; assigned_to: number | null },
  date: string | null,
) {
  const db = c.env.DB;
  const me = c.get("user");
  const open = await db.prepare(
    "SELECT id, due_date FROM followups WHERE lead_id = ? AND origin = 'lead_field' AND status IN ('scheduled','pending','rescheduled') ORDER BY id DESC LIMIT 1",
  ).bind(lead.id).first<{ id: number; due_date: string }>();
  if (!date) {
    if (open) await db.prepare("UPDATE followups SET status='cancelled', updated_at=? WHERE id=?").bind(new Date().toISOString(), open.id).run();
    return;
  }
  if (open) {
    if (open.due_date !== date) {
      await db.prepare("UPDATE followups SET due_date=?, assigned_to=?, updated_at=? WHERE id=?")
        .bind(date, lead.assigned_to, new Date().toISOString(), open.id).run();
    }
    return;
  }
  const reminder = Number(await getSetting(db, "default_reminder_minutes", "30"));
  const duration = Number(await getSetting(db, "default_followup_duration", "30"));
  await db.prepare(
    `INSERT INTO followups (lead_id, contact_person, company_name, phone, title, due_date, duration_minutes, type, assigned_to, reminder_minutes, origin, created_by)
     VALUES (?,?,?,?,?,?,?, 'general', ?, ?, 'lead_field', ?)`,
  ).bind(lead.id, lead.name, lead.business_name, lead.phone, `Follow up with ${lead.name}`, date, duration, lead.assigned_to, reminder, me.id).run();
}

export const completeSchema = z.object({ outcome: optStr(2000) });
export { fail };
