import { files } from "../lib/files";
import { Hono } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { auditStmt, fail, likeTerm, optStr, pageParams, parseBody, reqStr, getSetting, todayIn } from "../lib/util";
import { requireAdmin } from "../middleware";

const expenses = new Hono<AppContext>();
expenses.use("*", requireAdmin);

export const DEFAULT_CATEGORIES = ["Software & subscriptions", "Hosting & domains", "Salaries & contractors", "Marketing & advertising", "Office & rent", "Equipment", "Travel", "Professional fees", "Taxes & fees", "Other"];
const schema = z.object({
  name: reqStr(150), category: reqStr(60), amount: z.number().int().positive("Enter an amount above zero").max(100_000_000_000),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD date format"),
  payment_method: z.enum(["upi", "bank_transfer", "cash", "card", "other"]).nullish().transform((v) => v ?? null), vendor: optStr(120), notes: optStr(1000),
});
const SELECT = `SELECT e.*, (SELECT COUNT(*) FROM documents d WHERE d.entity_type='expense' AND d.entity_id=e.id) AS receipt_count FROM expenses e`;

async function checkDate(c: import("hono").Context<AppContext>, d: string) {
  const today = todayIn(await getSetting(c.env.DB, "timezone", "Asia/Kolkata"));
  if (d > today) fail(400, "The expense date can't be in the future");
}

expenses.get("/categories", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT DISTINCT category FROM expenses ORDER BY category").all<{ category: string }>();
  return c.json({ categories: [...new Set([...DEFAULT_CATEGORIES, ...results.map((r) => r.category)])] });
});

expenses.get("/summary", async (c) => {
  const tz = await getSetting(c.env.DB, "timezone", "Asia/Kolkata");
  const today = todayIn(tz);
  const year = /^\d{4}$/.test(c.req.query("year") ?? "") ? c.req.query("year")! : today.slice(0, 4);
  const month = today.slice(0, 7);
  const db = c.env.DB;
  const [tot, cat, mExp, mRev, mCash, revAll, cashAll] = await db.batch([
    db.prepare("SELECT COALESCE(SUM(amount),0) all_time, COALESCE(SUM(CASE WHEN substr(expense_date,1,7)=?1 THEN amount END),0) this_month, COALESCE(SUM(CASE WHEN substr(expense_date,1,4)=?2 THEN amount END),0) this_year FROM expenses").bind(month, today.slice(0, 4)),
    db.prepare("SELECT category, SUM(amount) amount, COUNT(*) n FROM expenses WHERE substr(expense_date,1,4)=? GROUP BY category ORDER BY amount DESC").bind(year),
    db.prepare("SELECT substr(expense_date,1,7) ym, SUM(amount) v FROM expenses WHERE substr(expense_date,1,4)=? GROUP BY ym").bind(year),
    db.prepare("SELECT substr(invoice_date,1,7) ym, SUM(taxable_total + adjustment_taxable) v FROM tax_invoices WHERE status='issued' AND substr(invoice_date,1,4)=? GROUP BY ym").bind(year),
    db.prepare("SELECT substr(payment_date,1,7) ym, SUM(amount) v FROM payments WHERE status='recorded' AND substr(payment_date,1,4)=? GROUP BY ym").bind(year),
    db.prepare("SELECT COALESCE(SUM(taxable_total + adjustment_taxable),0) all_time, COALESCE(SUM(CASE WHEN substr(invoice_date,1,7)=?1 THEN taxable_total + adjustment_taxable END),0) this_month, COALESCE(SUM(CASE WHEN substr(invoice_date,1,4)=?2 THEN taxable_total + adjustment_taxable END),0) this_year FROM tax_invoices WHERE status='issued'").bind(month, today.slice(0, 4)),
    db.prepare("SELECT COALESCE(SUM(amount),0) all_time, COALESCE(SUM(CASE WHEN substr(payment_date,1,7)=?1 THEN amount END),0) this_month, COALESCE(SUM(CASE WHEN substr(payment_date,1,4)=?2 THEN amount END),0) this_year FROM payments WHERE status='recorded'").bind(month, today.slice(0, 4)),
  ]);
  const map = (r: any) => new Map((r.results as any[]).map((x) => [x.ym, x.v]));
  const e = map(mExp), rv = map(mRev), ca = map(mCash);
  const T = tot.results[0] as any, R = revAll.results[0] as any, C = cashAll.results[0] as any;
  const pack = (k: string) => ({ revenue: R[k], cash_received: C[k], expenses: T[k], estimated_profit: R[k] - T[k], cash_after_expenses: C[k] - T[k] });
  return c.json({
    year, today,
    all_time: pack("all_time"), this_month: pack("this_month"), this_year: pack("this_year"),
    by_category: cat.results,
    monthly: Array.from({ length: 12 }, (_, i) => { const ym = `${year}-${String(i + 1).padStart(2, "0")}`; const rev = rv.get(ym) ?? 0, ex = e.get(ym) ?? 0; return { month: ym, revenue: rev, cash_received: ca.get(ym) ?? 0, expenses: ex, estimated_profit: rev - ex }; }),
  });
});

expenses.get("/:id/receipts", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, file_name, content_type, size_bytes, created_at, uploaded_by FROM documents WHERE entity_type='expense' AND entity_id=? ORDER BY created_at DESC").bind(Number(c.req.param("id"))).all();
  return c.json({ documents: results });
});

expenses.get("/", async (c) => {
  const { page, pageSize, offset } = pageParams(c);
  const where: string[] = []; const args: (string | number)[] = [];
  const cat = c.req.query("category"); if (cat) { where.push("e.category = ?"); args.push(cat); }
  const m = c.req.query("payment_method"); if (m) { where.push("e.payment_method = ?"); args.push(m); }
  const from = c.req.query("from"), to = c.req.query("to");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push("e.expense_date >= ?"); args.push(from); }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push("e.expense_date <= ?"); args.push(to); }
  const q = c.req.query("q")?.trim();
  if (q) { const t = likeTerm(q); where.push("(e.name LIKE ? ESCAPE '\\' OR e.vendor LIKE ? ESCAPE '\\' OR e.category LIKE ? ESCAPE '\\')"); args.push(t, t, t); }
  const W = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`${SELECT} ${W} ORDER BY e.expense_date DESC, e.id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS sum FROM expenses e ${W}`).bind(...args),
  ]);
  const t = total.results[0] as any;
  return c.json({ expenses: rows.results, total: t.n, sum: t.sum, page, pageSize });
});

expenses.post("/", async (c) => {
  const b = await parseBody(c, schema);
  await checkDate(c, b.expense_date);
  const r = await c.env.DB.prepare("INSERT INTO expenses (name, category, amount, expense_date, payment_method, vendor, notes, created_by) VALUES (?,?,?,?,?,?,?,?)")
    .bind(b.name, b.category, b.amount, b.expense_date, b.payment_method, b.vendor, b.notes, c.get("user").id).run();
  const id = r.meta.last_row_id as number;
  await auditStmt(c, "expense.created", "expense", id, { name: b.name, amount: b.amount, category: b.category }).run();
  return c.json({ expense: await c.env.DB.prepare(`${SELECT} WHERE e.id = ?`).bind(id).first() }, 201);
});

expenses.put("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const cur = await c.env.DB.prepare("SELECT * FROM expenses WHERE id = ?").bind(id).first<any>();
  if (!cur) return fail(404, "Expense not found");
  const b = await parseBody(c, schema);
  await checkDate(c, b.expense_date);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE expenses SET name=?, category=?, amount=?, expense_date=?, payment_method=?, vendor=?, notes=?, updated_at=? WHERE id=?")
      .bind(b.name, b.category, b.amount, b.expense_date, b.payment_method, b.vendor, b.notes, new Date().toISOString(), id),
    auditStmt(c, "expense.updated", "expense", id, { before: { amount: cur.amount, category: cur.category, date: cur.expense_date }, after: { amount: b.amount, category: b.category, date: b.expense_date } }),
  ]);
  return c.json({ expense: await c.env.DB.prepare(`${SELECT} WHERE e.id = ?`).bind(id).first() });
});

expenses.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const cur = await c.env.DB.prepare("SELECT * FROM expenses WHERE id = ?").bind(id).first<any>();
  if (!cur) return fail(404, "Expense not found");
  const { results: docs } = await c.env.DB.prepare("SELECT r2_key FROM documents WHERE entity_type='expense' AND entity_id=?").bind(id).all<{ r2_key: string }>();
  for (const d of docs) await files(c.env.DB).delete(d.r2_key);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM documents WHERE entity_type='expense' AND entity_id=?").bind(id),
    c.env.DB.prepare("DELETE FROM expenses WHERE id=?").bind(id),
    auditStmt(c, "expense.deleted", "expense", id, { name: cur.name, amount: cur.amount, category: cur.category, date: cur.expense_date }),
  ]);
  return c.json({ ok: true });
});

export default expenses;
