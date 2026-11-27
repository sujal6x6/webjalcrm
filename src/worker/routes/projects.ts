import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { activityStmt, audit, auditStmt, fail, likeTerm, optDate, optId, optMoney, optStr, pageParams, parseBody, reqStr } from "../lib/util";
import { requireAdmin } from "../middleware";
import { notifyAdmins, notifyUsers } from "../lib/notify";

export const PROJECT_STATUSES = ["not_started", "in_progress", "waiting_for_client", "under_review", "completed", "on_hold"] as const;

const base = {
  name: reqStr(150), client_id: z.number().int().positive(), service_id: optId,
  project_value: optMoney.transform((v) => v ?? 0), start_date: optDate, expected_completion_date: optDate,
  status: z.enum(PROJECT_STATUSES).default("not_started"), payment_status: z.enum(["unpaid", "partial", "paid"]).default("unpaid"),
  assigned_to: optId, description: optStr(5000), internal_notes: optStr(5000),
};
const fullSchema = z.object(base).refine((b) => !b.start_date || !b.expected_completion_date || b.expected_completion_date >= b.start_date, { message: "Expected completion can't be before the start date", path: ["expected_completion_date"] });
const employeeSchema = z.object({ status: base.status, internal_notes: base.internal_notes });
const taskSchema = z.object({
  title: reqStr(150), description: optStr(2000), status: z.enum(["todo", "in_progress", "done"]).default("todo"),
  assigned_to: optId, due_date: optDate,
});

const BASE = `SELECT p.*, c.name AS client_name, c.business_name AS client_business, s.name AS service_name, u.name AS assigned_name,
                (SELECT COUNT(*) FROM project_tasks t WHERE t.project_id = p.id) AS task_total,
                (SELECT COUNT(*) FROM project_tasks t WHERE t.project_id = p.id AND t.status = 'done') AS task_done
                FROM projects p JOIN clients c ON c.id = p.client_id LEFT JOIN services s ON s.id = p.service_id LEFT JOIN users u ON u.id = p.assigned_to`;
const label = (s: string) => s.replace(/_/g, " ").replace(/^./, (m) => m.toUpperCase());

const projects = new Hono<AppContext>();

export async function loadProject(c: Context<AppContext>, id: number) {
  const p = await c.env.DB.prepare(`${BASE} WHERE p.id = ?`).bind(id).first<any>();
  if (!p) return fail(404, "Project not found");
  const me = c.get("user");
  if (me.role === "employee" && p.assigned_to !== me.id) return fail(403, "This project is not assigned to you");
  return p;
}

async function validateRefs(c: Context<AppContext>, b: { client_id: number; service_id: number | null; assigned_to: number | null }, checkClient = true) {
  const db = c.env.DB;
  if (checkClient) {
    const cl = await db.prepare("SELECT status FROM clients WHERE id = ?").bind(b.client_id).first<{ status: string }>();
    if (!cl) fail(400, "Selected client does not exist");
    else if (cl.status === "archived") fail(400, "Archived clients can't receive new projects");
  }
  if (b.service_id != null && !(await db.prepare("SELECT 1 FROM services WHERE id = ?").bind(b.service_id).first())) fail(400, "Selected service does not exist");
  if (b.assigned_to != null && !(await db.prepare("SELECT 1 FROM users WHERE id = ? AND is_active = 1").bind(b.assigned_to).first())) fail(400, "Selected employee does not exist or is inactive");
}

projects.get("/", async (c) => {
  const me = c.get("user");
  const { page, pageSize, offset } = pageParams(c);
  const where: string[] = []; const args: (string | number)[] = [];
  if (me.role === "employee") { where.push("p.assigned_to = ?"); args.push(me.id); }
  const q = c.req.query("q")?.trim();
  if (q) { const t = likeTerm(q); where.push("(p.name LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR c.business_name LIKE ? ESCAPE '\\')"); args.push(t, t, t); }
  const st = c.req.query("status");
  if (st === "active") where.push("p.status NOT IN ('completed','on_hold')"); else if (st) { where.push("p.status = ?"); args.push(st); }
  const pay = c.req.query("payment_status"); if (pay) { where.push("p.payment_status = ?"); args.push(pay); }
  const client = Number(c.req.query("client_id")); if (client) { where.push("p.client_id = ?"); args.push(client); }
  const emp = c.req.query("assigned_to");
  if (emp && me.role === "super_admin") { if (emp === "none") where.push("p.assigned_to IS NULL"); else { where.push("p.assigned_to = ?"); args.push(Number(emp)); } }
  const W = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const sorts: Record<string, string> = { created_at: "p.created_at", name: "p.name COLLATE NOCASE", deadline: "p.expected_completion_date IS NULL, p.expected_completion_date", value: "p.project_value", status: "p.status" };
  const sort = sorts[c.req.query("sort") ?? ""] ?? sorts.created_at;
  const dir = c.req.query("dir") === "asc" ? "ASC" : "DESC";
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`${BASE} ${W} ORDER BY ${sort} ${dir}, p.id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM projects p JOIN clients c ON c.id = p.client_id ${W}`).bind(...args),
  ]);
  const list = me.role === "employee" ? (rows.results as any[]).map(({ project_value, ...r }) => r) : rows.results;
  return c.json({ projects: list, total: (total.results[0] as any).n, page, pageSize });
});

projects.post("/", requireAdmin, async (c) => {
  const me = c.get("user");
  const b = await parseBody(c, fullSchema);
  await validateRefs(c, b);
  const completed = b.status === "completed";
  const r = await c.env.DB.prepare(
    `INSERT INTO projects (name, client_id, service_id, project_value, start_date, expected_completion_date, status, payment_status, progress, completed_at, assigned_to, description, internal_notes, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(b.name, b.client_id, b.service_id, b.project_value, b.start_date, b.expected_completion_date, b.status, b.payment_status, completed ? 100 : 0,
    completed ? new Date().toISOString() : null, b.assigned_to, b.description, b.internal_notes, me.id).run();
  const id = r.meta.last_row_id as number;
  await c.env.DB.batch([
    activityStmt(c.env.DB, "project", id, "project_created", "Project created", null, me.id),
    activityStmt(c.env.DB, "client", b.client_id, "project_created", `Project created: ${b.name}`, null, me.id),
    auditStmt(c, "project.created", "project", id, { name: b.name, client_id: b.client_id }),
  ]);
  if (b.assigned_to && b.assigned_to !== me.id) await notifyUsers(c.env.DB, [b.assigned_to], { type: "project_assigned", title: `You were assigned a project: ${b.name}`, link: `/projects/${id}`, dedupe: `proj-assign:${id}:${b.assigned_to}` });
  return c.json({ project: await loadProject(c, id) }, 201);
});

projects.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const me = c.get("user");
  const admin = me.role === "super_admin";
  const project = await loadProject(c, id);
  const db = c.env.DB;
  const q = [
    db.prepare(`SELECT t.*, u.name AS assigned_name FROM project_tasks t LEFT JOIN users u ON u.id = t.assigned_to WHERE t.project_id = ? ORDER BY t.status = 'done', t.due_date IS NULL, t.due_date, t.id`).bind(id),
    db.prepare(`SELECT d.id, d.file_name, d.content_type, d.size_bytes, d.created_at, d.uploaded_by, u.name AS uploaded_by_name FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.entity_type='project' AND d.entity_id=? ORDER BY d.created_at DESC`).bind(id),
    db.prepare(`SELECT a.*, u.name AS user_name FROM activities a LEFT JOIN users u ON u.id=a.user_id WHERE a.entity_type='project' AND a.entity_id=? ORDER BY a.created_at DESC, a.id DESC LIMIT 200`).bind(id),
    db.prepare(admin
      ? "SELECT id, name, business_name, contact_person, phone, email, city, state, gstin, status FROM clients WHERE id = ?"
      : "SELECT id, name, business_name, contact_person, phone, email FROM clients WHERE id = ?").bind(project.client_id),
  ];
  if (admin) q.push(
    db.prepare("SELECT id, invoice_number, invoice_date, status, payment_status, grand_total, adjustment_total, amount_paid, balance FROM tax_invoices WHERE project_id = ? ORDER BY invoice_date DESC").bind(id),
    db.prepare("SELECT COALESCE(SUM(p.amount),0) AS paid FROM payments p JOIN tax_invoices t ON t.id = p.tax_invoice_id WHERE t.project_id = ? AND p.status='recorded'").bind(id),
  );
  const r = await db.batch(q);
  if (!admin) delete project.project_value;
  return c.json({
    project, tasks: r[0].results, documents: r[1].results, activities: r[2].results, client: r[3].results[0] ?? null,
    invoices: admin ? r[4].results : [], paid_amount: admin ? (r[5].results[0] as any).paid : null,
  });
});

async function afterStatusChange(c: Context<AppContext>, cur: any, status: string, name: string) {
  const me = c.get("user");
  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  if (status === "completed" && cur.status !== "completed") stmts.push(c.env.DB.prepare("UPDATE projects SET completed_at=?, progress=100 WHERE id=?").bind(now, cur.id));
  if (status !== "completed" && cur.status === "completed") stmts.push(c.env.DB.prepare("UPDATE projects SET completed_at=NULL WHERE id=?").bind(cur.id));
  if (status !== cur.status) {
    stmts.push(activityStmt(c.env.DB, "project", cur.id, "status_change", `Status changed: ${label(cur.status)} → ${label(status)}`, null, me.id));
    if (status === "completed") stmts.push(activityStmt(c.env.DB, "client", cur.client_id, "project_completed", `Project completed: ${name}`, null, me.id));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  if (status === "completed" && cur.status !== "completed") await notifyAdmins(c.env.DB, { type: "project_completed", title: `Project completed: ${name}`, link: `/projects/${cur.id}`, dedupe: `proj-done:${cur.id}` }, me.id);
}

projects.put("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const me = c.get("user");
  const cur = await loadProject(c, id);
  if (me.role === "employee") {
    const b = await parseBody(c, employeeSchema);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE projects SET status=?, internal_notes=?, updated_at=? WHERE id=?").bind(b.status, b.internal_notes, new Date().toISOString(), id),
      auditStmt(c, "project.updated", "project", id, { status: b.status }),
    ]);
    await afterStatusChange(c, cur, b.status, cur.name);
    return c.json({ project: await loadProject(c, id) });
  }
  const b = await parseBody(c, fullSchema);
  await validateRefs(c, b, b.client_id !== cur.client_id);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE projects SET name=?, client_id=?, service_id=?, project_value=?, start_date=?, expected_completion_date=?, status=?, payment_status=?,
         assigned_to=?, description=?, internal_notes=?, updated_at=? WHERE id=?`,
    ).bind(b.name, b.client_id, b.service_id, b.project_value, b.start_date, b.expected_completion_date, b.status, b.payment_status, b.assigned_to, b.description, b.internal_notes, new Date().toISOString(), id),
    auditStmt(c, "project.updated", "project", id, { status: b.status, value: b.project_value, assigned_to: b.assigned_to }),
  ]);
  await afterStatusChange(c, cur, b.status, b.name);
  if (b.assigned_to !== cur.assigned_to) {
    await activityStmt(c.env.DB, "project", id, "assignment", "Project reassigned", null, me.id).run();
    if (b.assigned_to && b.assigned_to !== me.id) await notifyUsers(c.env.DB, [b.assigned_to], { type: "project_assigned", title: `You were assigned a project: ${b.name}`, link: `/projects/${id}`, dedupe: `proj-assign:${id}:${b.assigned_to}` });
  }
  return c.json({ project: await loadProject(c, id) });
});

projects.post("/:id/notes", async (c) => {
  const id = Number(c.req.param("id"));
  await loadProject(c, id);
  const b = await parseBody(c, z.object({ note: reqStr(5000) }));
  await activityStmt(c.env.DB, "project", id, "note", "Note added", b.note, c.get("user").id).run();
  return c.json({ ok: true }, 201);
});

// ───────────── Tasks ─────────────
async function recalcProgress(c: Context<AppContext>, projectId: number) {
  await c.env.DB.prepare(
    `UPDATE projects SET progress = COALESCE((SELECT CAST(ROUND(100.0 * SUM(status='done') / COUNT(*)) AS INTEGER) FROM project_tasks WHERE project_id = ?1), progress), updated_at = ?2
      WHERE id = ?1 AND status <> 'completed'`,
  ).bind(projectId, new Date().toISOString()).run();
}
async function checkTaskAssignee(c: Context<AppContext>, id: number | null) {
  if (id != null && !(await c.env.DB.prepare("SELECT 1 FROM users WHERE id=? AND is_active=1").bind(id).first())) fail(400, "Selected employee does not exist or is inactive");
}

projects.post("/:id/tasks", async (c) => {
  const id = Number(c.req.param("id"));
  const p = await loadProject(c, id);
  const me = c.get("user");
  const b = await parseBody(c, taskSchema);
  await checkTaskAssignee(c, b.assigned_to);
  const r = await c.env.DB.prepare("INSERT INTO project_tasks (project_id, title, description, status, assigned_to, due_date, completed_at) VALUES (?,?,?,?,?,?,?)")
    .bind(id, b.title, b.description, b.status, b.assigned_to, b.due_date, b.status === "done" ? new Date().toISOString() : null).run();
  await activityStmt(c.env.DB, "project", id, "task_created", `Task added: ${b.title}`, null, me.id).run();
  await recalcProgress(c, id);
  return c.json({ id: r.meta.last_row_id }, 201);
});

projects.put("/:id/tasks/:taskId", async (c) => {
  const id = Number(c.req.param("id")), taskId = Number(c.req.param("taskId"));
  await loadProject(c, id);
  const me = c.get("user");
  const t = await c.env.DB.prepare("SELECT * FROM project_tasks WHERE id=? AND project_id=?").bind(taskId, id).first<any>();
  if (!t) return fail(404, "Task not found");
  const b = await parseBody(c, taskSchema);
  await checkTaskAssignee(c, b.assigned_to);
  const done = b.status === "done";
  await c.env.DB.prepare("UPDATE project_tasks SET title=?, description=?, status=?, assigned_to=?, due_date=?, completed_at=?, updated_at=? WHERE id=?")
    .bind(b.title, b.description, b.status, b.assigned_to, b.due_date, done ? (t.completed_at ?? new Date().toISOString()) : null, new Date().toISOString(), taskId).run();
  if (b.status !== t.status) await activityStmt(c.env.DB, "project", id, "task_status", `Task “${b.title}”: ${label(t.status)} → ${label(b.status)}`, null, me.id).run();
  await recalcProgress(c, id);
  return c.json({ ok: true });
});

projects.delete("/:id/tasks/:taskId", async (c) => {
  const id = Number(c.req.param("id")), taskId = Number(c.req.param("taskId"));
  await loadProject(c, id);
  const t = await c.env.DB.prepare("SELECT title FROM project_tasks WHERE id=? AND project_id=?").bind(taskId, id).first<{ title: string }>();
  if (!t) return fail(404, "Task not found");
  await c.env.DB.prepare("DELETE FROM project_tasks WHERE id=?").bind(taskId).run();
  await activityStmt(c.env.DB, "project", id, "task_deleted", `Task removed: ${t.title}`, null, c.get("user").id).run();
  await recalcProgress(c, id);
  return c.json({ ok: true });
});

export default projects;
