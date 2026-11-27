import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import {
  activityStmt, auditStmt, fail, likeTerm, optEmail, optGstin, optPhone, optPin, optStr, optUrl, pageParams, parseBody, reqStr,
} from "../lib/util";
import { createFollowup, followupSchema } from "../lib/followups";
import { requireAdmin } from "../middleware";
import { stateCodeFor } from "../lib/gst";

const clientSchema = z.object({
  name: reqStr(120),
  business_name: optStr(160),
  contact_person: optStr(120),
  phone: optPhone,
  email: optEmail,
  website: optUrl,
  business_category: optStr(100),
  billing_address: optStr(500),
  city: optStr(80),
  state: optStr(80),
  pin_code: optPin,
  gstin: optGstin,
  client_type: z.enum(["business", "individual"]).default("business"),
  status: z.enum(["active", "inactive"]).default("active"),
  notes: optStr(5000),
});

// Employees may see clients they work with: a project assigned to them, or a client converted from their lead.
const EMP_VISIBLE = `(EXISTS (SELECT 1 FROM projects p WHERE p.client_id = c.id AND p.assigned_to = ?1)
                      OR EXISTS (SELECT 1 FROM leads l WHERE l.id = c.source_lead_id AND l.assigned_to = ?1))`;

const clients = new Hono<AppContext>();

export async function loadClient(c: Context<AppContext>, id: number) {
  const me = c.get("user");
  const row = await c.env.DB.prepare(
    `SELECT c.* FROM clients c WHERE c.id = ?2 ${me.role === "employee" ? `AND ${EMP_VISIBLE}` : ""}`,
  ).bind(me.id, id).first<any>();
  if (!row) return fail(404, "Client not found");
  if (me.role === "employee") { // limited view: no billing or tax identity
    row.gstin = null; row.billing_address = null; row.pin_code = null; row.state_code = null;
  }
  return row;
}

clients.get("/", async (c) => {
  const me = c.get("user");
  const { page, pageSize, offset } = pageParams(c);
  const where: string[] = [];
  const args: (string | number)[] = [me.id];
  if (me.role === "employee") where.push(EMP_VISIBLE);
  const status = c.req.query("status");
  if (status === "all") { /* everything */ } else { where.push("c.status = ?"); args.push(status || "active"); }
  const q = c.req.query("q")?.trim();
  if (q) {
    const t = likeTerm(q);
    where.push("(c.name LIKE ? ESCAPE '\\' OR c.business_name LIKE ? ESCAPE '\\' OR c.contact_person LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\')");
    args.push(t, t, t, t, t);
  }
  const W = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const sortMap: Record<string, string> = { name: "c.name COLLATE NOCASE", created_at: "c.created_at", outstanding: "outstanding" };
  const sort = sortMap[c.req.query("sort") ?? ""] ?? "c.name COLLATE NOCASE";
  const dir = c.req.query("dir") === "desc" ? "DESC" : "ASC";
  const outstanding = me.role === "super_admin"
    ? "(SELECT COALESCE(SUM(t.balance),0) FROM tax_invoices t WHERE t.client_id=c.id AND t.status='issued')"
    : "0";
  // ?1 is reserved for the user id, so positional args after it start at ?2; bind in order using unnumbered "?" safely:
  const sql = `SELECT c.id, c.name, c.business_name, c.contact_person, c.phone, c.email, c.city, c.status, c.client_type, c.created_at,
                 ${outstanding} AS outstanding,
                 (SELECT COUNT(*) FROM projects p WHERE p.client_id=c.id AND p.status NOT IN ('completed')) AS open_projects
               FROM clients c ${W} ORDER BY ${sort} ${dir}, c.id DESC LIMIT ? OFFSET ?`;
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(renumber(sql)).bind(...args, pageSize, offset),
    c.env.DB.prepare(renumber(`SELECT COUNT(*) AS n FROM clients c ${W}`)).bind(...args),
  ]);
  return c.json({ clients: rows.results, total: (total.results[0] as any).n, page, pageSize });
});

/** Converts bare "?" placeholders to ?2, ?3… so the shared ?1 (current user id) keeps working. */
function renumber(sql: string): string {
  let n = 1;
  return sql.replace(/\?(\d+)?/g, (m, d) => (d ? m : `?${++n}`));
}

clients.post("/", requireAdmin, async (c) => {
  const me = c.get("user");
  const b = await parseBody(c, clientSchema);
  const res = await c.env.DB.prepare(
    `INSERT INTO clients (name, business_name, contact_person, phone, email, website, business_category, billing_address, city, state,
       state_code, pin_code, gstin, client_type, status, notes, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(b.name, b.business_name, b.contact_person, b.phone, b.email, b.website, b.business_category, b.billing_address, b.city, b.state,
    b.gstin ? b.gstin.slice(0, 2) : stateCodeFor(b.state), b.pin_code, b.gstin, b.client_type, b.status, b.notes, me.id).run();
  const id = res.meta.last_row_id as number;
  await c.env.DB.batch([
    activityStmt(c.env.DB, "client", id, "client_created", "Client created", null, me.id),
    auditStmt(c, "client.created", "client", id, { name: b.name }),
  ]);
  return c.json({ client: await loadClient(c, id) }, 201);
});

clients.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const me = c.get("user");
  const client = await loadClient(c, id);
  const db = c.env.DB;
  const admin = me.role === "super_admin";
  const sourceLead = client.source_lead_id ?? 0;
  const q = [
    db.prepare(`SELECT p.id, p.name, p.status, p.payment_status, p.project_value, p.start_date, p.expected_completion_date, p.progress, s.name AS service_name
                  FROM projects p LEFT JOIN services s ON s.id=p.service_id WHERE p.client_id=? ${admin ? "" : "AND p.assigned_to=" + me.id}
                  ORDER BY p.created_at DESC`).bind(id),
    db.prepare(`SELECT f.*, u.name AS assigned_name FROM followups f LEFT JOIN users u ON u.id=f.assigned_to
                 WHERE f.client_id=?1 OR f.lead_id=?2 ORDER BY f.due_date DESC, f.due_time DESC LIMIT 100`).bind(id, sourceLead),
    db.prepare(`SELECT a.*, u.name AS user_name FROM activities a LEFT JOIN users u ON u.id=a.user_id
                 WHERE (a.entity_type='client' AND a.entity_id=?1) OR (a.entity_type='lead' AND a.entity_id=?2)
                 ORDER BY a.created_at DESC, a.id DESC LIMIT 200`).bind(id, sourceLead),
    db.prepare("SELECT id, name, status, created_at FROM leads WHERE id = ?").bind(sourceLead),
  ];
  if (admin) {
    q.push(
      db.prepare(`SELECT id, invoice_number, invoice_date, status, payment_status, grand_total, amount_paid, balance FROM tax_invoices WHERE client_id=? ORDER BY invoice_date DESC, id DESC`).bind(id),
      db.prepare(`SELECT id, invoice_number, issue_date, status, grand_total FROM proforma_invoices WHERE client_id=? ORDER BY issue_date DESC, id DESC`).bind(id),
      db.prepare(`SELECT p.id, p.amount, p.payment_date, p.method, p.transaction_id, p.status, t.invoice_number
                    FROM payments p LEFT JOIN tax_invoices t ON t.id=p.tax_invoice_id WHERE p.client_id=? ORDER BY p.payment_date DESC, p.id DESC`).bind(id),
      db.prepare(`SELECT id, file_name, content_type, size_bytes, created_at FROM documents WHERE entity_type='client' AND entity_id=? ORDER BY created_at DESC`).bind(id),
      db.prepare(`SELECT DISTINCT s.id, s.name FROM services s WHERE s.id IN (SELECT service_id FROM projects WHERE client_id=?1)
                    OR s.id IN (SELECT i.service_id FROM tax_invoice_items i JOIN tax_invoices t ON t.id=i.invoice_id WHERE t.client_id=?1 AND t.status='issued')`).bind(id),
    );
  }
  const r = await db.batch(q);
  const invoices = admin ? r[4].results : [];
  const outstanding = (invoices as any[]).filter((i) => i.status === "issued").reduce((s, i) => s + i.balance, 0);
  return c.json({
    client,
    projects: r[0].results, followups: r[1].results, activities: r[2].results, source_lead: r[3].results[0] ?? null,
    invoices, proformas: admin ? r[5].results : [], payments: admin ? r[6].results : [],
    documents: admin ? r[7].results : [], services: admin ? r[8].results : [],
    outstanding_balance: outstanding, financials_visible: admin,
  });
});

clients.put("/:id", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  const cur = await loadClient(c, id);
  const b = await parseBody(c, clientSchema);
  if (cur.status === "archived") return fail(400, "Restore this client before editing it");
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE clients SET name=?, business_name=?, contact_person=?, phone=?, email=?, website=?, business_category=?, billing_address=?,
         city=?, state=?, state_code=?, pin_code=?, gstin=?, client_type=?, status=?, notes=?, updated_at=? WHERE id=?`,
    ).bind(b.name, b.business_name, b.contact_person, b.phone, b.email, b.website, b.business_category, b.billing_address, b.city, b.state,
      b.gstin ? b.gstin.slice(0, 2) : stateCodeFor(b.state), b.pin_code, b.gstin, b.client_type, b.status, b.notes, new Date().toISOString(), id),
    auditStmt(c, "client.updated", "client", id, { gstin_changed: b.gstin !== cur.gstin }),
  ]);
  return c.json({ client: await loadClient(c, id) });
});

for (const [path, to, act] of [["archive", "archived", "client.archived"], ["restore", "active", "client.restored"]] as const) {
  clients.post(`/:id/${path}`, requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    await loadClient(c, id);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE clients SET status=?, updated_at=? WHERE id=?").bind(to, new Date().toISOString(), id),
      activityStmt(c.env.DB, "client", id, to === "archived" ? "archived" : "restored", to === "archived" ? "Client archived" : "Client restored", null, c.get("user").id),
      auditStmt(c, act, "client", id),
    ]);
    return c.json({ ok: true });
  });
}

clients.post("/:id/notes", async (c) => {
  const id = Number(c.req.param("id"));
  await loadClient(c, id);
  const b = await parseBody(c, z.object({ note: reqStr(5000) }));
  await activityStmt(c.env.DB, "client", id, "note", "Note added", b.note, c.get("user").id).run();
  return c.json({ ok: true }, 201);
});

clients.post("/:id/followups", async (c) => {
  const id = Number(c.req.param("id"));
  const client = await loadClient(c, id);
  if (client.status === "archived") return fail(400, "Restore this client before scheduling follow-ups");
  const b = await parseBody(c, followupSchema);
  const fid = await createFollowup(c, { client_id: id }, { contact_person: client.contact_person ?? client.name, company_name: client.business_name, phone: client.phone }, b);
  return c.json({ id: fid }, 201);
});

// ───────────── Custom per-client pricing (used when invoicing in Phase 3) ─────────────
clients.get("/:id/prices", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  await loadClient(c, id);
  const { results } = await c.env.DB.prepare(
    `SELECT cp.service_id, cp.price, cp.notes, s.name AS service_name, s.default_price FROM client_prices cp JOIN services s ON s.id = cp.service_id
      WHERE cp.client_id = ? ORDER BY s.name COLLATE NOCASE`).bind(id).all();
  return c.json({ prices: results });
});

clients.put("/:id/prices", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  await loadClient(c, id);
  const b = await parseBody(c, z.object({ service_id: z.number().int().positive(), price: z.number().int().min(0).max(100_000_000_000), notes: optStr(300) }));
  if (!(await c.env.DB.prepare("SELECT 1 FROM services WHERE id = ?").bind(b.service_id).first())) return fail(400, "Selected service does not exist");
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO client_prices (client_id, service_id, price, notes) VALUES (?,?,?,?)
                      ON CONFLICT(client_id, service_id) DO UPDATE SET price=excluded.price, notes=excluded.notes, updated_at=?5`).bind(id, b.service_id, b.price, b.notes, new Date().toISOString()),
    auditStmt(c, "client.price_set", "client", id, { service_id: b.service_id, price: b.price }),
  ]);
  return c.json({ ok: true });
});

clients.delete("/:id/prices/:serviceId", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  await loadClient(c, id);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM client_prices WHERE client_id = ? AND service_id = ?").bind(id, Number(c.req.param("serviceId"))),
    auditStmt(c, "client.price_removed", "client", id, { service_id: Number(c.req.param("serviceId")) }),
  ]);
  return c.json({ ok: true });
});

export default clients;
