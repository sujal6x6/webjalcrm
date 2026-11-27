import { Hono } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import {
  activityStmt, audit, auditStmt, fail, likeTerm, optDate, optEmail, optId, optMoney, optPhone, optStr, optUrl,
  pageParams, parseBody, PRIORITIES, reqStr, optGstin, optPin,
} from "../lib/util";
import { createFollowup, followupSchema, syncLeadFollowup } from "../lib/followups";
import { requireAdmin } from "../middleware";
import { notifyAdmins, notifyUsers } from "../lib/notify";
import { stateCodeFor } from "../lib/gst";

export const LEAD_STATUSES = ["new", "contacted", "interested", "proposal_sent", "negotiation", "converted", "lost"] as const;

const leadSchema = z.object({
  name: reqStr(120),
  business_name: optStr(160),
  phone: optPhone,
  email: optEmail,
  website: optUrl,
  business_category: optStr(100),
  source: optStr(60),
  service_id: optId,
  estimated_budget: optMoney,
  priority: z.enum(PRIORITIES).default("medium"),
  status: z.enum(LEAD_STATUSES).default("new"),
  assigned_to: optId,
  next_followup_date: optDate,
  notes: optStr(5000),
  lost_reason: optStr(500),
});

const BASE = `SELECT l.*, s.name AS service_name, u.name AS assigned_name
                FROM leads l LEFT JOIN services s ON s.id = l.service_id LEFT JOIN users u ON u.id = l.assigned_to`;
const SORTS: Record<string, string> = {
  created_at: "l.created_at", name: "l.name COLLATE NOCASE", status: "l.status", budget: "l.estimated_budget",
  next_followup: "l.next_followup_date IS NULL, l.next_followup_date",
  priority: "CASE l.priority WHEN 'urgent' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END",
};

const leads = new Hono<AppContext>();

export async function loadLead(c: import("hono").Context<AppContext>, id: number) {
  const lead = await c.env.DB.prepare(`${BASE} WHERE l.id = ?`).bind(id).first<any>();
  if (!lead) return fail(404, "Lead not found");
  const me = c.get("user");
  if (me.role === "employee" && lead.assigned_to !== me.id) return fail(403, "This lead is not assigned to you");
  return lead;
}

async function assertAssignable(c: import("hono").Context<AppContext>, userId: number | null) {
  if (userId == null) return;
  const u = await c.env.DB.prepare("SELECT 1 FROM users WHERE id = ? AND is_active = 1").bind(userId).first();
  if (!u) fail(400, "Selected employee does not exist or is inactive");
}
async function assertService(c: import("hono").Context<AppContext>, id: number | null) {
  if (id == null) return;
  if (!(await c.env.DB.prepare("SELECT 1 FROM services WHERE id = ?").bind(id).first())) fail(400, "Selected service does not exist");
}

leads.get("/", async (c) => {
  const me = c.get("user");
  const { page, pageSize, offset } = pageParams(c);
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (me.role === "employee") { where.push("l.assigned_to = ?"); args.push(me.id); }
  const q = c.req.query("q")?.trim();
  if (q) {
    where.push("(l.name LIKE ? ESCAPE '\\' OR l.business_name LIKE ? ESCAPE '\\' OR l.phone LIKE ? ESCAPE '\\' OR l.email LIKE ? ESCAPE '\\')");
    const t = likeTerm(q); args.push(t, t, t, t);
  }
  const status = c.req.query("status"); if (status) { where.push("l.status = ?"); args.push(status); }
  const source = c.req.query("source"); if (source) { where.push("l.source = ?"); args.push(source); }
  const service = Number(c.req.query("service_id")); if (service) { where.push("l.service_id = ?"); args.push(service); }
  const priority = c.req.query("priority"); if (priority) { where.push("l.priority = ?"); args.push(priority); }
  const emp = c.req.query("assigned_to");
  if (emp && me.role === "super_admin") {
    if (emp === "none") where.push("l.assigned_to IS NULL"); else { where.push("l.assigned_to = ?"); args.push(Number(emp)); }
  }
  const W = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const sort = SORTS[c.req.query("sort") ?? ""] ?? SORTS.created_at;
  const dir = c.req.query("dir") === "asc" ? "ASC" : "DESC";
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`${BASE} ${W} ORDER BY ${sort} ${dir}, l.id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM leads l ${W}`).bind(...args),
  ]);
  return c.json({ leads: rows.results, total: (total.results[0] as any).n, page, pageSize });
});

leads.post("/", async (c) => {
  const me = c.get("user");
  const b = await parseBody(c, leadSchema);
  if (b.status === "converted") return fail(400, "Use “Convert to client” to convert a lead");
  const assigned = me.role === "employee" ? me.id : b.assigned_to ?? me.id;
  await assertAssignable(c, assigned);
  await assertService(c, b.service_id);
  const res = await c.env.DB.prepare(
    `INSERT INTO leads (name, business_name, phone, email, website, business_category, source, service_id, estimated_budget,
       priority, status, assigned_to, next_followup_date, notes, lost_reason, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(b.name, b.business_name, b.phone, b.email, b.website, b.business_category, b.source, b.service_id, b.estimated_budget,
    b.priority, b.status, assigned, b.next_followup_date, b.notes, b.status === "lost" ? b.lost_reason : null, me.id).run();
  const id = res.meta.last_row_id as number;
  await c.env.DB.batch([
    activityStmt(c.env.DB, "lead", id, "lead_created", "Lead created", b.source ? `Source: ${b.source}` : null, me.id),
    auditStmt(c, "lead.created", "lead", id, { name: b.name }),
  ]);
  if (b.next_followup_date) await syncLeadFollowup(c, { id, name: b.name, business_name: b.business_name, phone: b.phone, assigned_to: assigned }, b.next_followup_date);
  await notifyAdmins(c.env.DB, { type: "new_lead", title: `New lead: ${b.name}`, body: [b.business_name, b.source].filter(Boolean).join(" · ") || null, link: `/leads/${id}`, dedupe: `new-lead:${id}` }, me.id);
  if (assigned && assigned !== me.id) await notifyUsers(c.env.DB, [assigned], { type: "new_lead", title: `Lead assigned to you: ${b.name}`, link: `/leads/${id}`, dedupe: `lead-assigned:${id}:${assigned}` });
  return c.json({ lead: await loadLead(c, id) }, 201);
});

leads.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const lead = await loadLead(c, id);
  const db = c.env.DB;
  const [acts, fups, client] = await db.batch([
    db.prepare(`SELECT a.*, u.name AS user_name FROM activities a LEFT JOIN users u ON u.id = a.user_id
                 WHERE a.entity_type='lead' AND a.entity_id=? ORDER BY a.created_at DESC, a.id DESC LIMIT 200`).bind(id),
    db.prepare(`SELECT f.*, u.name AS assigned_name FROM followups f LEFT JOIN users u ON u.id=f.assigned_to
                 WHERE f.lead_id=? ORDER BY f.due_date DESC, f.due_time DESC LIMIT 100`).bind(id),
    db.prepare("SELECT id, name, business_name FROM clients WHERE id = ?").bind(lead.converted_client_id ?? 0),
  ]);
  return c.json({ lead, activities: acts.results, followups: fups.results, client: client.results[0] ?? null });
});

leads.put("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const me = c.get("user");
  const cur = await loadLead(c, id);
  const b = await parseBody(c, leadSchema);
  const isConverted = cur.status === "converted";
  if (b.status === "converted" && !isConverted) return fail(400, "Use “Convert to client” to convert a lead");
  if (isConverted && b.status !== "converted") return fail(400, "A converted lead's status cannot be changed");
  const assigned = me.role === "employee" ? cur.assigned_to : b.assigned_to;
  if (assigned !== cur.assigned_to) await assertAssignable(c, assigned);
  if (b.service_id !== cur.service_id) await assertService(c, b.service_id);
  const lost = b.status === "lost" ? b.lost_reason : null;
  const db = c.env.DB;
  const stmts = [
    db.prepare(
      `UPDATE leads SET name=?, business_name=?, phone=?, email=?, website=?, business_category=?, source=?, service_id=?,
         estimated_budget=?, priority=?, status=?, assigned_to=?, next_followup_date=?, notes=?, lost_reason=?, updated_at=? WHERE id=?`,
    ).bind(b.name, b.business_name, b.phone, b.email, b.website, b.business_category, b.source, b.service_id, b.estimated_budget,
      b.priority, b.status, assigned, b.next_followup_date, b.notes, lost, new Date().toISOString(), id),
    auditStmt(c, "lead.updated", "lead", id, { status: b.status }),
  ];
  if (b.status !== cur.status) stmts.push(activityStmt(db, "lead", id, "status_change", `Status changed: ${label(cur.status)} → ${label(b.status)}`, lost, me.id));
  if (assigned !== cur.assigned_to) stmts.push(activityStmt(db, "lead", id, "assignment", "Lead reassigned", null, me.id));
  await db.batch(stmts);
  if (b.next_followup_date !== cur.next_followup_date) {
    await syncLeadFollowup(c, { id, name: b.name, business_name: b.business_name, phone: b.phone, assigned_to: assigned }, b.next_followup_date);
    await activityStmt(db, "lead", id, "followup_scheduled", b.next_followup_date ? `Next follow-up set to ${b.next_followup_date}` : "Next follow-up cleared", null, me.id).run();
  }
  return c.json({ lead: await loadLead(c, id) });
});

leads.post("/:id/notes", async (c) => {
  const id = Number(c.req.param("id"));
  await loadLead(c, id);
  const b = await parseBody(c, z.object({ note: reqStr(5000) }));
  await activityStmt(c.env.DB, "lead", id, "note", "Note added", b.note, c.get("user").id).run();
  return c.json({ ok: true }, 201);
});

leads.post("/:id/followups", async (c) => {
  const id = Number(c.req.param("id"));
  const lead = await loadLead(c, id);
  const b = await parseBody(c, followupSchema);
  const fid = await createFollowup(c, { lead_id: id }, { contact_person: lead.name, company_name: lead.business_name, phone: lead.phone }, b);
  return c.json({ id: fid }, 201);
});

leads.post("/:id/convert", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  const me = c.get("user");
  const lead = await loadLead(c, id);
  if (lead.converted_client_id || lead.status === "converted") return fail(409, "This lead has already been converted");
  const b = await parseBody(c, z.object({
    client_type: z.enum(["business", "individual"]).default("business"),
    contact_person: optStr(120), billing_address: optStr(500), city: optStr(80), state: optStr(80),
    pin_code: optPin, gstin: optGstin,
  }));
  const db = c.env.DB;
  const now = new Date().toISOString();
  const stateCode = b.gstin ? b.gstin.slice(0, 2) : stateCodeFor(b.state);
  try {
    await db.batch([
      db.prepare(
        `INSERT INTO clients (name, business_name, contact_person, phone, email, website, business_category, billing_address, city, state,
           state_code, pin_code, gstin, client_type, notes, source_lead_id, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).bind(lead.name, lead.business_name, b.contact_person ?? lead.name, lead.phone, lead.email, lead.website, lead.business_category,
        b.billing_address, b.city, b.state, stateCode, b.pin_code, b.gstin, b.client_type, lead.notes, id, me.id),
      db.prepare(
        `UPDATE leads SET status='converted', converted_client_id=(SELECT id FROM clients WHERE source_lead_id=?1),
           converted_at=?2, updated_at=?2, lost_reason=NULL WHERE id=?1 AND converted_client_id IS NULL`,
      ).bind(id, now),
      db.prepare("INSERT INTO activities (entity_type, entity_id, type, title, user_id) VALUES ('lead', ?, 'converted', 'Converted to client', ?)").bind(id, me.id),
      db.prepare(
        `INSERT INTO activities (entity_type, entity_id, type, title, description, user_id)
         VALUES ('client', (SELECT id FROM clients WHERE source_lead_id=?1), 'client_created', 'Client created from lead', ?2, ?3)`,
      ).bind(id, `Converted from lead “${lead.name}”`, me.id),
      auditStmt(c, "lead.converted", "lead", id, { name: lead.name }),
    ]);
  } catch (e) {
    if (String(e).includes("UNIQUE")) return fail(409, "This lead has already been converted");
    throw e;
  }
  const client = await db.prepare("SELECT id FROM clients WHERE source_lead_id = ?").bind(id).first<{ id: number }>();
  await notifyAdmins(db, { type: "client_converted", title: `New client: ${lead.name}`, body: "Converted from a lead", link: `/clients/${client!.id}`, dedupe: `converted:${id}` }, me.id);
  return c.json({ client_id: client!.id }, 201);
});

leads.delete("/:id", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  const lead = await loadLead(c, id);
  if (lead.converted_client_id) return fail(409, "Converted leads cannot be deleted because they hold the client's origin history");
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM activities WHERE entity_type='lead' AND entity_id=?").bind(id),
    c.env.DB.prepare("DELETE FROM leads WHERE id=?").bind(id),
    auditStmt(c, "lead.deleted", "lead", id, { name: lead.name }),
  ]);
  return c.json({ ok: true });
});

const label = (s: string) => s.replace(/_/g, " ").replace(/^./, (m) => m.toUpperCase());
export default leads;
