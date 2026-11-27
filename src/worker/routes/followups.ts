import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import {
  activityStmt, auditStmt, fail, fuSql, getSetting, likeTerm, nowLocal, optId, optPhone, optStr, pageParams, parseBody, addDays, reqStr, OPEN_STATUSES,
} from "../lib/util";
import { createFollowup, followupSchema } from "../lib/followups";
import { loadLead } from "./leads";
import { loadClient } from "./clients";

const followups = new Hono<AppContext>();

const contactFields = { contact_person: optStr(120), company_name: optStr(160), phone: optPhone };
const createSchema = followupSchema.extend({ lead_id: optId, client_id: optId, ...contactFields });
const editSchema = followupSchema.extend(contactFields);
const completeSchema = z.object({ outcome: optStr(2000), next: followupSchema.nullish().transform((v) => v ?? null) });

const SELECT = `SELECT f.*, u.name AS assigned_name, l.name AS lead_name, c.name AS client_name,
                       COALESCE(l.business_name, c.business_name) AS business_name
                  FROM followups f LEFT JOIN users u ON u.id = f.assigned_to
                  LEFT JOIN leads l ON l.id = f.lead_id LEFT JOIN clients c ON c.id = f.client_id`;

async function clock(c: Context<AppContext>) {
  const tz = await getSetting(c.env.DB, "timezone", "Asia/Kolkata");
  return { tz, ...nowLocal(tz) };
}
const withDisplay = (rows: any[], now: { date: string; time: string }) => rows.map((r) => ({
  ...r,
  display_status: ["scheduled", "pending", "rescheduled"].includes(r.status) &&
    (r.due_date < now.date || (r.due_date === now.date && r.due_time && r.due_time < now.time)) ? "overdue" : r.status,
}));

async function loadFollowup(c: Context<AppContext>, id: number) {
  const f = await c.env.DB.prepare(`${SELECT} WHERE f.id = ?`).bind(id).first<any>();
  if (!f) return fail(404, "Follow-up not found");
  const me = c.get("user");
  if (me.role === "employee" && f.assigned_to !== me.id) return fail(403, "This follow-up is not assigned to you");
  return f;
}
const isOpen = (f: any) => ["scheduled", "pending", "rescheduled"].includes(f.status);
const targetOf = (f: any) => (f.lead_id ? { entity: ["lead", f.lead_id] as const, t: { lead_id: f.lead_id } } : { entity: ["client", f.client_id] as const, t: { client_id: f.client_id } });

// ───────────── Listing (calendar range or paginated list) ─────────────
followups.get("/", async (c) => {
  const me = c.get("user");
  const now = await clock(c);
  const fu = fuSql(now.date, now.time);
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (me.role === "employee") { where.push("f.assigned_to = ?"); args.push(me.id); }
  const from = c.req.query("from"), to = c.req.query("to");
  const isRange = !!(from && to);
  if (isRange) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from!) || !/^\d{4}-\d{2}-\d{2}$/.test(to!)) return fail(400, "from and to must be YYYY-MM-DD dates");
    where.push("f.due_date BETWEEN ? AND ?"); args.push(from!, to!);
  }
  const status = c.req.query("status");
  if (status === "open") where.push(fu.open);
  else if (status === "overdue") where.push(`${fu.open} AND ${fu.overdue}`);
  else if (status === "today") where.push(`${fu.open} AND ${fu.today}`);
  else if (status === "upcoming") where.push(`${fu.open} AND ${fu.upcoming}`);
  else if (status && status !== "all") { where.push("f.status = ?"); args.push(status); }
  for (const k of ["type", "priority"] as const) { const v = c.req.query(k); if (v) { where.push(`f.${k} = ?`); args.push(v); } }
  const emp = Number(c.req.query("assigned_to")); if (emp && me.role === "super_admin") { where.push("f.assigned_to = ?"); args.push(emp); }
  const lead = Number(c.req.query("lead_id")); if (lead) { where.push("f.lead_id = ?"); args.push(lead); }
  const client = Number(c.req.query("client_id")); if (client) { where.push("f.client_id = ?"); args.push(client); }
  const q = c.req.query("q")?.trim();
  if (q) {
    const t = likeTerm(q);
    where.push("(f.title LIKE ? ESCAPE '\\' OR f.contact_person LIKE ? ESCAPE '\\' OR f.company_name LIKE ? ESCAPE '\\' OR f.phone LIKE ? ESCAPE '\\')");
    args.push(t, t, t, t);
  }
  const W = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const desc = c.req.query("dir") === "desc" || (!c.req.query("dir") && ["completed", "cancelled"].includes(status ?? ""));
  const order = `ORDER BY f.due_date ${desc ? "DESC" : "ASC"}, f.due_time IS NULL, f.due_time ${desc ? "DESC" : "ASC"}, f.id`;
  if (isRange) {
    const { results } = await c.env.DB.prepare(`${SELECT} ${W} ${order} LIMIT 1000`).bind(...args).all();
    return c.json({ followups: withDisplay(results, now), today: now.date });
  }
  const { page, pageSize, offset } = pageParams(c);
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`${SELECT} ${W} ${order} LIMIT ? OFFSET ?`).bind(...args, pageSize, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM followups f ${W}`).bind(...args),
  ]);
  return c.json({ followups: withDisplay(rows.results, now), total: (total.results[0] as any).n, page, pageSize, today: now.date });
});

// ───────────── Dashboard counters + analytics ─────────────
followups.get("/summary", async (c) => {
  const me = c.get("user");
  const now = await clock(c);
  const fu = fuSql(now.date, now.time);
  const scope = me.role === "employee" ? `AND f.assigned_to = ${me.id}` : "";
  const lscope = me.role === "employee" ? `AND l.assigned_to = ${me.id}` : "";
  const month = now.date.slice(0, 7);
  const weeks: string[] = [];
  const monday = (d: string) => { const dt = new Date(`${d}T00:00:00Z`); const dow = (dt.getUTCDay() + 6) % 7; return addDays(d, -dow); };
  for (let i = 7; i >= 0; i--) weeks.push(addDays(monday(now.date), -7 * i));
  const months = Array.from({ length: 6 }, (_, i) => { const [y, m] = now.date.split("-").map(Number); return new Date(Date.UTC(y, m - 1 - (5 - i), 1)).toISOString().slice(0, 7); });
  const db = c.env.DB;
  const [cur, mon, wk, mo, conv] = await db.batch([
    db.prepare(`SELECT COUNT(*) FILTER (WHERE ${fu.open} AND ${fu.today}) today, COUNT(*) FILTER (WHERE ${fu.open} AND ${fu.upcoming}) upcoming,
                COUNT(*) FILTER (WHERE ${fu.open} AND ${fu.overdue}) overdue, COUNT(*) FILTER (WHERE ${fu.open}) scheduled,
                COUNT(*) FILTER (WHERE f.status='completed') completed_all FROM followups f WHERE 1=1 ${scope}`),
    db.prepare(`SELECT COUNT(*) FILTER (WHERE f.status <> 'cancelled') total, COUNT(*) FILTER (WHERE f.status='completed') completed,
                COUNT(*) FILTER (WHERE ${fu.open} AND NOT ${fu.overdue}) pending, COUNT(*) FILTER (WHERE ${fu.open} AND ${fu.overdue}) overdue
                FROM followups f WHERE substr(f.due_date,1,7) = ? ${scope}`).bind(month),
    db.prepare(`SELECT date(f.due_date,'weekday 0','-6 days') wk, COUNT(*) total, COUNT(*) FILTER (WHERE f.status='completed') completed
                FROM followups f WHERE f.status <> 'cancelled' AND f.due_date >= ? AND f.due_date < ? ${scope} GROUP BY wk`).bind(weeks[0], addDays(weeks[7], 7)),
    db.prepare(`SELECT substr(f.due_date,1,7) ym, COUNT(*) total, COUNT(*) FILTER (WHERE f.status='completed') completed
                FROM followups f WHERE f.status <> 'cancelled' AND substr(f.due_date,1,7) >= ? ${scope} GROUP BY ym`).bind(months[0]),
    db.prepare(`SELECT COUNT(DISTINCT l.id) with_fu, COUNT(DISTINCT CASE WHEN l.status='converted' THEN l.id END) converted
                FROM leads l JOIN followups f ON f.lead_id = l.id AND f.status='completed' WHERE 1=1 ${lscope}`),
  ]);
  const one = (r: any) => (r.results[0] ?? {}) as Record<string, number>;
  const C = one(cur), M = one(mon), V = one(conv);
  const wmap = new Map((wk.results as any[]).map((r) => [r.wk, r])), mmap = new Map((mo.results as any[]).map((r) => [r.ym, r]));
  return c.json({
    today_date: now.date,
    counters: { today: C.today ?? 0, upcoming: C.upcoming ?? 0, overdue: C.overdue ?? 0, scheduled: C.scheduled ?? 0, completed: M.completed ?? 0 },
    month: { total: M.total ?? 0, completed: M.completed ?? 0, pending: M.pending ?? 0, overdue: M.overdue ?? 0, completion_pct: M.total ? Math.round(((M.completed ?? 0) / M.total) * 100) : 0 },
    weekly: weeks.map((w) => ({ week: w, total: (wmap.get(w) as any)?.total ?? 0, completed: (wmap.get(w) as any)?.completed ?? 0 })),
    monthly: months.map((m) => ({ month: m, total: (mmap.get(m) as any)?.total ?? 0, completed: (mmap.get(m) as any)?.completed ?? 0 })),
    conversion: { leads_with_completed_followup: V.with_fu ?? 0, converted: V.converted ?? 0, rate: V.with_fu ? Math.round(((V.converted ?? 0) / V.with_fu) * 1000) / 10 : 0 },
  });
});

// ───────────── Create ─────────────
followups.post("/", async (c) => {
  const b = await parseBody(c, createSchema);
  if ((b.lead_id == null) === (b.client_id == null)) return fail(400, "Choose either a lead or a client for this follow-up");
  let defaults: { contact_person: string | null; company_name: string | null; phone: string | null };
  let target: { lead_id: number } | { client_id: number };
  if (b.lead_id != null) {
    const l = await loadLead(c, b.lead_id);
    if (l.status === "converted") return fail(400, "This lead is now a client — schedule the follow-up on the client instead");
    defaults = { contact_person: l.name, company_name: l.business_name, phone: l.phone }; target = { lead_id: b.lead_id };
  } else {
    const cl = await loadClient(c, b.client_id!);
    if (cl.status === "archived") return fail(400, "Restore this client before scheduling follow-ups");
    defaults = { contact_person: cl.contact_person ?? cl.name, company_name: cl.business_name, phone: cl.phone }; target = { client_id: b.client_id! };
  }
  if (b.assigned_to != null && c.get("user").role === "super_admin") {
    if (!(await c.env.DB.prepare("SELECT 1 FROM users WHERE id=? AND is_active=1").bind(b.assigned_to).first())) return fail(400, "Selected employee does not exist or is inactive");
  }
  const id = await createFollowup(c, target, {
    contact_person: b.contact_person ?? defaults.contact_person, company_name: b.company_name ?? defaults.company_name, phone: b.phone ?? defaults.phone,
  }, b);
  return c.json({ followup: await loadFollowup(c, id) }, 201);
});

followups.get("/:id", async (c) => {
  const f = await loadFollowup(c, Number(c.req.param("id")));
  return c.json({ followup: withDisplay([f], await clock(c))[0] });
});

// ───────────── Reschedule / edit ─────────────
async function reschedule(c: Context<AppContext>, f: any, date: string, time: string | null, extraReset = false) {
  const me = c.get("user");
  const changed = date !== f.due_date || time !== f.due_time;
  if (!changed && !extraReset) return;
  const now = new Date().toISOString();
  const { entity } = targetOf(f);
  const stmts = [
    c.env.DB.prepare(`UPDATE followups SET due_date=?, due_time=?, status=?, reminder_sent_at=NULL, updated_at=? WHERE id=?`)
      .bind(date, time, changed ? "rescheduled" : f.status, now, f.id),
  ];
  if (changed) {
    stmts.push(activityStmt(c.env.DB, entity[0], entity[1], "followup_rescheduled", `Follow-up rescheduled: ${f.title}`, `${f.due_date}${f.due_time ? " " + f.due_time : ""} → ${date}${time ? " " + time : ""}`, me.id));
    if (f.origin === "lead_field" && f.lead_id) stmts.push(c.env.DB.prepare("UPDATE leads SET next_followup_date=?, updated_at=? WHERE id=?").bind(date, now, f.lead_id));
    stmts.push(auditStmt(c, "followup.rescheduled", "followup", f.id, { from: f.due_date, to: date }));
  }
  await c.env.DB.batch(stmts);
}

followups.patch("/:id/reschedule", async (c) => {
  const f = await loadFollowup(c, Number(c.req.param("id")));
  if (!isOpen(f)) return fail(409, `A ${f.status} follow-up can't be rescheduled`);
  const b = await parseBody(c, z.object({
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD date format"),
    due_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use the HH:MM time format").nullish(),
  }));
  await reschedule(c, f, b.due_date, b.due_time === undefined ? f.due_time : b.due_time);
  return c.json({ followup: withDisplay([await loadFollowup(c, f.id)], await clock(c))[0] });
});

followups.put("/:id", async (c) => {
  const me = c.get("user");
  const f = await loadFollowup(c, Number(c.req.param("id")));
  if (!isOpen(f)) return fail(409, `A ${f.status} follow-up can't be edited`);
  const b = await parseBody(c, editSchema);
  const assignee = me.role === "employee" ? f.assigned_to : b.assigned_to ?? f.assigned_to;
  if (assignee !== f.assigned_to && !(await c.env.DB.prepare("SELECT 1 FROM users WHERE id=? AND is_active=1").bind(assignee).first())) return fail(400, "Selected employee does not exist or is inactive");
  await c.env.DB.prepare(
    `UPDATE followups SET title=?, description=?, type=?, priority=?, assigned_to=?, reminder_minutes=?, notes=?, contact_person=?, company_name=?, phone=?, updated_at=? WHERE id=?`,
  ).bind(b.title, b.description, b.type, b.priority, assignee, b.reminder_minutes, b.notes, b.contact_person, b.company_name, b.phone, new Date().toISOString(), f.id).run();
  await reschedule(c, { ...f }, b.due_date, b.due_time, b.reminder_minutes !== f.reminder_minutes);
  await auditStmt(c, "followup.updated", "followup", f.id).run();
  return c.json({ followup: withDisplay([await loadFollowup(c, f.id)], await clock(c))[0] });
});

// ───────────── Complete / cancel ─────────────
followups.post("/:id/complete", async (c) => {
  const me = c.get("user");
  const f = await loadFollowup(c, Number(c.req.param("id")));
  if (f.status === "completed") return fail(409, "This follow-up is already completed");
  if (f.status === "cancelled") return fail(409, "A cancelled follow-up cannot be completed");
  const b = await parseBody(c, completeSchema);
  const now = new Date().toISOString();
  const { entity, t } = targetOf(f);
  const stmts = [
    c.env.DB.prepare("UPDATE followups SET status='completed', outcome=?, completed_at=?, completed_by=?, updated_at=? WHERE id=?").bind(b.outcome, now, me.id, now, f.id),
    activityStmt(c.env.DB, entity[0], entity[1], "followup_completed", `Follow-up completed: ${f.title}`, b.outcome, me.id),
    auditStmt(c, "followup.completed", "followup", f.id),
  ];
  if (f.origin === "lead_field" && f.lead_id) stmts.push(c.env.DB.prepare("UPDATE leads SET next_followup_date=NULL, updated_at=? WHERE id=? AND next_followup_date=?").bind(now, f.lead_id, f.due_date));
  await c.env.DB.batch(stmts);
  let nextId: number | null = null;
  if (b.next) nextId = await createFollowup(c, t, { contact_person: f.contact_person, company_name: f.company_name, phone: f.phone }, b.next);
  return c.json({ ok: true, next_id: nextId });
});

followups.post("/:id/cancel", async (c) => {
  const me = c.get("user");
  const f = await loadFollowup(c, Number(c.req.param("id")));
  if (!isOpen(f)) return fail(409, `A ${f.status} follow-up can't be cancelled`);
  const b = await parseBody(c, z.object({ reason: optStr(500) }));
  const now = new Date().toISOString();
  const { entity } = targetOf(f);
  const stmts = [
    c.env.DB.prepare("UPDATE followups SET status='cancelled', outcome=?, updated_at=? WHERE id=?").bind(b.reason, now, f.id),
    activityStmt(c.env.DB, entity[0], entity[1], "followup_cancelled", `Follow-up cancelled: ${f.title}`, b.reason, me.id),
    auditStmt(c, "followup.cancelled", "followup", f.id),
  ];
  if (f.origin === "lead_field" && f.lead_id) stmts.push(c.env.DB.prepare("UPDATE leads SET next_followup_date=NULL, updated_at=? WHERE id=? AND next_followup_date=?").bind(now, f.lead_id, f.due_date));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

export default followups;
