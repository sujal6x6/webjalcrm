import { Hono } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { activityStmt, auditStmt, fail, likeTerm, optId, optStr, pageParams, parseBody } from "../lib/util";
import { clock, recomputePaid, syncProjectPayment } from "../lib/invoicing";
import { requireAdmin } from "../middleware";

const payments = new Hono<AppContext>();
payments.use("*", requireAdmin);

const schema = z.object({
  tax_invoice_id: optId, proforma_invoice_id: optId,
  amount: z.number().int().positive("Enter an amount above zero").max(100_000_000_000),
  payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD date format"),
  method: z.enum(["upi", "bank_transfer", "cash", "other"]),
  transaction_id: optStr(100), notes: optStr(500),
  idempotency_key: z.string().min(8).max(100).nullish().transform((v) => v ?? null),
  confirm_duplicate: z.boolean().optional(),
});

const SELECT = `SELECT p.*, c.name AS client_name, t.invoice_number, pr.invoice_number AS proforma_number
                  FROM payments p JOIN clients c ON c.id = p.client_id LEFT JOIN tax_invoices t ON t.id = p.tax_invoice_id LEFT JOIN proforma_invoices pr ON pr.id = p.proforma_invoice_id`;

payments.get("/", async (c) => {
  const { page, pageSize, offset } = pageParams(c);
  const where: string[] = []; const args: (string | number)[] = [];
  const st = c.req.query("status") ?? "recorded"; if (st !== "all") { where.push("p.status = ?"); args.push(st); }
  const client = Number(c.req.query("client_id")); if (client) { where.push("p.client_id = ?"); args.push(client); }
  const inv = Number(c.req.query("tax_invoice_id")); if (inv) { where.push("p.tax_invoice_id = ?"); args.push(inv); }
  const m = c.req.query("method"); if (m) { where.push("p.method = ?"); args.push(m); }
  const from = c.req.query("from"), to = c.req.query("to");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push("p.payment_date >= ?"); args.push(from); }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push("p.payment_date <= ?"); args.push(to); }
  const q = c.req.query("q")?.trim();
  if (q) { const t = likeTerm(q); where.push("(c.name LIKE ? ESCAPE '\\' OR p.transaction_id LIKE ? ESCAPE '\\' OR t.invoice_number LIKE ? ESCAPE '\\')"); args.push(t, t, t); }
  const W = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const J = "FROM payments p JOIN clients c ON c.id = p.client_id LEFT JOIN tax_invoices t ON t.id = p.tax_invoice_id";
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`${SELECT} ${W} ORDER BY p.payment_date DESC, p.id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN p.status='recorded' THEN p.amount END),0) AS sum ${J} ${W}`).bind(...args),
  ]);
  const t = total.results[0] as any;
  return c.json({ payments: rows.results, total: t.n, sum_recorded: t.sum, page, pageSize });
});

// Who owes what: clients with unpaid balances on issued invoices.
payments.get("/outstanding", async (c) => {
  const { today } = await clock(c);
  const { results } = await c.env.DB.prepare(
    `SELECT c.id AS client_id, c.name AS client_name, c.business_name, COUNT(*) AS invoices, SUM(t.balance) AS balance,
            SUM(CASE WHEN t.due_date IS NOT NULL AND t.due_date < ?1 THEN t.balance ELSE 0 END) AS overdue, MIN(t.due_date) AS oldest_due
       FROM tax_invoices t JOIN clients c ON c.id = t.client_id WHERE t.status = 'issued' AND t.balance > 0 GROUP BY c.id ORDER BY balance DESC`).bind(today).all();
  return c.json({ clients: results, total_outstanding: (results as any[]).reduce((s, r) => s + r.balance, 0) });
});

payments.post("/", async (c) => {
  const me = c.get("user"), db = c.env.DB;
  const b = await parseBody(c, schema);
  if ((b.tax_invoice_id == null) === (b.proforma_invoice_id == null)) return fail(400, "Choose either a tax invoice or a proforma invoice (for an advance)");
  const { today } = await clock(c);
  if (b.payment_date > today) return fail(400, "The payment date can't be in the future");

  if (b.idempotency_key) { // a repeated submit of the same form returns the original payment instead of recording twice
    const prev = await db.prepare(`${SELECT} WHERE p.idempotency_key = ?`).bind(b.idempotency_key).first();
    if (prev) return c.json({ payment: prev, duplicate: true });
  }

  let clientId: number, label: string, guardInsert: D1PreparedStatement, after: D1PreparedStatement[];
  const vals = [b.amount, b.payment_date, b.method, b.transaction_id, b.idempotency_key, b.notes, me.id];
  const recent = new Date(Date.now() - 10 * 60_000).toISOString();

  if (b.tax_invoice_id != null) {
    const inv = await db.prepare("SELECT * FROM tax_invoices WHERE id = ?").bind(b.tax_invoice_id).first<any>();
    if (!inv) return fail(404, "Invoice not found");
    if (inv.status !== "issued") return fail(409, inv.status === "draft" ? "Issue the invoice before recording payments" : "This invoice is cancelled");
    if (b.payment_date < inv.invoice_date) return fail(400, "The payment date can't be before the invoice date");
    const balance = inv.grand_total + inv.adjustment_total - inv.amount_paid;
    if (b.amount > balance) return fail(400, balance <= 0 ? "This invoice is already fully paid." : `The amount is more than the outstanding balance (${(balance / 100).toFixed(2)}).`);
    if (!b.confirm_duplicate && !b.transaction_id) {
      const dup = await db.prepare("SELECT id FROM payments WHERE tax_invoice_id=? AND amount=? AND payment_date=? AND method=? AND status='recorded' AND created_at > ?").bind(inv.id, b.amount, b.payment_date, b.method, recent).first();
      if (dup) return c.json({ error: "A payment with the same amount, date and method was recorded for this invoice a moment ago. Confirm if this is a separate payment.", code: "possible_duplicate" }, 409);
    }
    clientId = inv.client_id; label = inv.invoice_number;
    guardInsert = db.prepare(`INSERT INTO payments (client_id, tax_invoice_id, amount, payment_date, method, transaction_id, idempotency_key, notes, created_by)
                              SELECT t.client_id, t.id, ?, ?, ?, ?, ?, ?, ? FROM tax_invoices t WHERE t.id = ? AND t.status = 'issued' AND t.balance >= ?`).bind(...vals, inv.id, b.amount);
    after = recomputePaid(db, inv.id);
  } else {
    const pr = await db.prepare("SELECT * FROM proforma_invoices WHERE id = ?").bind(b.proforma_invoice_id).first<any>();
    if (!pr) return fail(404, "Proforma invoice not found");
    if (!["draft", "sent", "accepted"].includes(pr.status)) return fail(409, `Advance payments can't be recorded against a ${pr.status} proforma invoice. Pay the tax invoice instead.`);
    const got = await db.prepare("SELECT COALESCE(SUM(amount),0) AS a FROM payments WHERE proforma_invoice_id=? AND tax_invoice_id IS NULL AND status='recorded'").bind(pr.id).first<{ a: number }>();
    if (b.amount > pr.grand_total - (got?.a ?? 0)) return fail(400, "The advance is more than the proforma invoice's remaining value.");
    clientId = pr.client_id; label = `${pr.invoice_number} (advance)`;
    guardInsert = db.prepare(`INSERT INTO payments (client_id, proforma_invoice_id, amount, payment_date, method, transaction_id, idempotency_key, notes, created_by)
                              SELECT p.client_id, p.id, ?, ?, ?, ?, ?, ?, ? FROM proforma_invoices p WHERE p.id = ? AND p.status IN ('draft','sent','accepted')
                                AND p.grand_total - (SELECT COALESCE(SUM(amount),0) FROM payments WHERE proforma_invoice_id = p.id AND tax_invoice_id IS NULL AND status='recorded') >= ?`).bind(...vals, pr.id, b.amount);
    after = [];
  }
  let res: D1Result[];
  try { res = await db.batch([guardInsert, ...after]); }
  catch (e) {
    if (String(e).includes("UNIQUE")) return fail(409, String(e).includes("idempotency") ? "This payment was already recorded." : "A payment with this transaction ID and method is already recorded for this invoice.");
    throw e;
  }
  if (!res[0].meta.changes) return fail(409, "The invoice's balance changed while saving, so the payment was not recorded. Refresh and try again.");
  const id = res[0].meta.last_row_id as number;
  await db.batch([
    activityStmt(db, "client", clientId, "payment_received", `Payment of ₹${(b.amount / 100).toFixed(2)} received`, `${label} · ${b.method.replace("_", " ")}`, me.id),
    auditStmt(c, "payment.recorded", "payment", id, { client_id: clientId, invoice: label, amount: b.amount, method: b.method, txn: b.transaction_id }),
  ]);
  if (b.tax_invoice_id != null) await syncProjectPayment(db, (await db.prepare("SELECT project_id FROM tax_invoices WHERE id=?").bind(b.tax_invoice_id).first<any>())?.project_id);
  return c.json({ payment: await db.prepare(`${SELECT} WHERE p.id = ?`).bind(id).first() }, 201);
});

payments.post("/:id/void", async (c) => {
  const id = Number(c.req.param("id")), db = c.env.DB;
  const b = await parseBody(c, z.object({ reason: z.string().trim().min(5, "Give a reason (at least 5 characters)").max(500) }));
  const p = await db.prepare("SELECT * FROM payments WHERE id = ?").bind(id).first<any>();
  if (!p) return fail(404, "Payment not found");
  if (p.status === "void") return fail(409, "This payment is already voided");
  const stmts = [db.prepare("UPDATE payments SET status='void', void_reason=? WHERE id=? AND status='recorded'").bind(b.reason, id)];
  if (p.tax_invoice_id) stmts.push(...recomputePaid(db, p.tax_invoice_id));
  stmts.push(activityStmt(db, "client", p.client_id, "payment_voided", `Payment of ₹${(p.amount / 100).toFixed(2)} voided`, b.reason, c.get("user").id), auditStmt(c, "payment.voided", "payment", id, { amount: p.amount, reason: b.reason }));
  await db.batch(stmts);
  if (p.tax_invoice_id) await syncProjectPayment(db, (await db.prepare("SELECT project_id FROM tax_invoices WHERE id=?").bind(p.tax_invoice_id).first<any>())?.project_id);
  return c.json({ ok: true });
});

export default payments;
