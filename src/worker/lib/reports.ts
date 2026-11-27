import { addDays, getSetting, todayIn, tzOffsetMinutes } from "./util";
import { fiscalYear } from "./gst";

export type ColType = "text" | "date" | "money" | "number" | "percent";
export interface Col { key: string; label: string; type: ColType }
export interface Report {
  type: string; title: string; subtitle: string; columns: Col[]; rows: Record<string, any>[]; totals?: Record<string, any> | null; notes: string[];
  chart?: { x: string; kind: "bar" | "line"; series: { key: string; label: string }[] } | null;
}
export interface Params { from: string; to: string; group: string; today: string; tz: string; offset: string }

export const REPORTS: { type: string; title: string; description: string; groups?: { id: string; label: string }[]; ranged: boolean }[] = [
  { type: "monthly_revenue", title: "Monthly revenue", description: "Invoiced revenue (excluding GST) and cash received, month by month.", ranged: true },
  { type: "yearly_revenue", title: "Yearly revenue", description: "Revenue, cash, expenses and estimated profit by financial year (April–March).", ranged: true },
  { type: "client_revenue", title: "Client-wise revenue", description: "What each client has been invoiced, paid and still owes.", ranged: true },
  { type: "service_revenue", title: "Service-wise revenue", description: "Revenue by service, from invoice lines.", ranged: true },
  { type: "outstanding", title: "Outstanding payments", description: "Every issued invoice that still has a balance, as of today.", ranged: false },
  { type: "paid_invoices", title: "Paid invoices", description: "Issued invoices that are fully paid.", ranged: true },
  { type: "unpaid_invoices", title: "Unpaid invoices", description: "Issued invoices that are unpaid or partly paid.", ranged: true },
  { type: "lead_conversion", title: "Lead conversion", description: "How many leads were won and lost.", ranged: true, groups: [{ id: "month", label: "By month" }, { id: "source", label: "By source" }] },
  { type: "project_performance", title: "Project performance", description: "Delivery against deadlines, tasks and billing.", ranged: true },
  { type: "monthly_expenses", title: "Monthly expenses", description: "Spend by month or by category.", ranged: true, groups: [{ id: "month", label: "By month" }, { id: "category", label: "By category" }] },
  { type: "estimated_profit", title: "Estimated profit", description: "Revenue minus expenses, month by month, next to cash actually received.", ranged: true },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []; let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  const ey = Number(to.slice(0, 4)), em = Number(to.slice(5, 7));
  while ((y < ey || (y === ey && m <= em)) && out.length < 120) { out.push(`${y}-${String(m).padStart(2, "0")}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
const sum = (rows: any[], k: string) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const money = (key: string, label: string): Col => ({ key, label, type: "money" });
const num = (key: string, label: string): Col => ({ key, label, type: "number" });
const text = (key: string, label: string): Col => ({ key, label, type: "text" });
const dte = (key: string, label: string): Col => ({ key, label, type: "date" });
const REVENUE_NOTE = "Revenue is the taxable value of issued tax invoices, net of credit and debit notes, excluding GST. Cash received includes GST and counts only recorded payments.";

export async function parseParams(db: D1Database, q: (k: string) => string | undefined): Promise<Params> {
  const tz = await getSetting(db, "timezone", "Asia/Kolkata");
  const today = todayIn(tz);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const [y, m] = today.split(".")[0].split("-").map(Number);
  const def = new Date(Date.UTC(y, m - 1 - 11, 1)).toISOString().slice(0, 10);
  let from = q("from") && re.test(q("from")!) ? q("from")! : def;
  let to = q("to") && re.test(q("to")!) ? q("to")! : today;
  if (from > to) [from, to] = [to, from];
  const off = tzOffsetMinutes(tz);
  return { from, to, group: q("group") ?? "", today, tz, offset: `'${off >= 0 ? "+" : "-"}${Math.abs(off)} minutes'` };
}

export async function buildReport(db: D1Database, type: string, p: Params): Promise<Report | null> {
  const meta = REPORTS.find((r) => r.type === type);
  if (!meta) return null;
  const period = `${p.from} to ${p.to}`;
  const base = { type, title: meta.title, notes: [] as string[], chart: null as Report["chart"], totals: null as Record<string, any> | null };
  const range = (col: string) => `${col} >= ?1 AND ${col} <= ?2`;
  const all = async (sql: string, ...args: unknown[]) => (await db.prepare(sql).bind(...args).all<any>()).results;

  if (type === "monthly_revenue" || type === "estimated_profit") {
    const [inv, cash, exp] = await Promise.all([
      all(`SELECT substr(invoice_date,1,7) ym, COUNT(*) invoices, SUM(taxable_total+adjustment_taxable) revenue, SUM(grand_total+adjustment_total-(taxable_total+adjustment_taxable)) gst, SUM(grand_total+adjustment_total) invoiced
             FROM tax_invoices WHERE status='issued' AND ${range("invoice_date")} GROUP BY ym`, p.from, p.to),
      all(`SELECT substr(payment_date,1,7) ym, SUM(amount) cash FROM payments WHERE status='recorded' AND ${range("payment_date")} GROUP BY ym`, p.from, p.to),
      all(`SELECT substr(expense_date,1,7) ym, SUM(amount) expenses FROM expenses WHERE ${range("expense_date")} GROUP BY ym`, p.from, p.to),
    ]);
    const I = new Map(inv.map((r) => [r.ym, r])), C = new Map(cash.map((r) => [r.ym, r.cash])), E = new Map(exp.map((r) => [r.ym, r.expenses]));
    const rows = monthsBetween(p.from, p.to).map((ym) => {
      const i = I.get(ym) ?? {}; const revenue = i.revenue ?? 0, cashIn = C.get(ym) ?? 0, ex = E.get(ym) ?? 0;
      return { month: monthLabel(ym), ym, invoices: i.invoices ?? 0, revenue, gst: i.gst ?? 0, invoiced: i.invoiced ?? 0, cash: cashIn, expenses: ex, profit: revenue - ex, cash_after: cashIn - ex };
    });
    if (type === "monthly_revenue") {
      return { ...base, subtitle: period, columns: [text("month", "Month"), num("invoices", "Invoices"), money("revenue", "Revenue (excl. GST)"), money("gst", "GST & round-off"), money("invoiced", "Invoice total"), money("cash", "Cash received")], rows,
        totals: { month: "Total", invoices: sum(rows, "invoices"), revenue: sum(rows, "revenue"), gst: sum(rows, "gst"), invoiced: sum(rows, "invoiced"), cash: sum(rows, "cash") }, notes: [REVENUE_NOTE, "Credit and debit notes are counted in the month of the invoice they adjust."],
        chart: { x: "month", kind: "bar", series: [{ key: "revenue", label: "Revenue" }, { key: "cash", label: "Cash received" }] } };
    }
    return { ...base, subtitle: period, columns: [text("month", "Month"), money("revenue", "Revenue (excl. GST)"), money("cash", "Cash received"), money("expenses", "Expenses"), money("profit", "Estimated profit"), money("cash_after", "Cash after expenses")], rows,
      totals: { month: "Total", revenue: sum(rows, "revenue"), cash: sum(rows, "cash"), expenses: sum(rows, "expenses"), profit: sum(rows, "profit"), cash_after: sum(rows, "cash_after") },
      notes: [REVENUE_NOTE, "Estimated profit = revenue − expenses. It ignores GST input credit, income tax and unpaid invoices, so treat it as a guide, not an accounting profit."],
      chart: { x: "month", kind: "bar", series: [{ key: "revenue", label: "Revenue" }, { key: "expenses", label: "Expenses" }, { key: "profit", label: "Estimated profit" }] } };
  }

  if (type === "yearly_revenue") {
    const [inv, cash, exp] = await Promise.all([
      all(`SELECT substr(invoice_date,1,7) ym, COUNT(*) invoices, SUM(taxable_total+adjustment_taxable) revenue, SUM(grand_total+adjustment_total) invoiced FROM tax_invoices WHERE status='issued' AND ${range("invoice_date")} GROUP BY ym`, p.from, p.to),
      all(`SELECT substr(payment_date,1,7) ym, SUM(amount) cash FROM payments WHERE status='recorded' AND ${range("payment_date")} GROUP BY ym`, p.from, p.to),
      all(`SELECT substr(expense_date,1,7) ym, SUM(amount) expenses FROM expenses WHERE ${range("expense_date")} GROUP BY ym`, p.from, p.to),
    ]);
    const g = new Map<string, any>(); const slot = (ym: string) => { const k = fiscalYear(`${ym}-01`); if (!g.has(k)) g.set(k, { fy: `FY 20${k}`, key: k, invoices: 0, revenue: 0, invoiced: 0, cash: 0, expenses: 0 }); return g.get(k); };
    inv.forEach((r) => { const s = slot(r.ym); s.invoices += r.invoices; s.revenue += r.revenue; s.invoiced += r.invoiced; });
    cash.forEach((r) => { slot(r.ym).cash += r.cash; }); exp.forEach((r) => { slot(r.ym).expenses += r.expenses; });
    const rows = [...g.values()].sort((a, b) => a.key.localeCompare(b.key)).map((r) => ({ ...r, profit: r.revenue - r.expenses }));
    return { ...base, subtitle: `${period} · financial years run April to March`, columns: [text("fy", "Financial year"), num("invoices", "Invoices"), money("revenue", "Revenue (excl. GST)"), money("invoiced", "Invoice total"), money("cash", "Cash received"), money("expenses", "Expenses"), money("profit", "Estimated profit")], rows,
      totals: { fy: "Total", invoices: sum(rows, "invoices"), revenue: sum(rows, "revenue"), invoiced: sum(rows, "invoiced"), cash: sum(rows, "cash"), expenses: sum(rows, "expenses"), profit: sum(rows, "profit") }, notes: [REVENUE_NOTE, "A date range that cuts a financial year in half reports only the months inside the range."],
      chart: { x: "fy", kind: "bar", series: [{ key: "revenue", label: "Revenue" }, { key: "expenses", label: "Expenses" }, { key: "cash", label: "Cash received" }] } };
  }

  if (type === "client_revenue") {
    const rows = await all(`SELECT c.name AS client, COALESCE(c.business_name,'') AS business, COUNT(*) invoices, SUM(t.taxable_total+t.adjustment_taxable) revenue, SUM(t.grand_total+t.adjustment_total) invoiced, SUM(t.amount_paid) received, SUM(t.balance) outstanding
        FROM tax_invoices t JOIN clients c ON c.id=t.client_id WHERE t.status='issued' AND ${range("t.invoice_date")} GROUP BY c.id ORDER BY revenue DESC`, p.from, p.to);
    return { ...base, subtitle: period, columns: [text("client", "Client"), text("business", "Business"), num("invoices", "Invoices"), money("revenue", "Revenue (excl. GST)"), money("invoiced", "Invoice total"), money("received", "Received"), money("outstanding", "Outstanding")], rows,
      totals: { client: "Total", invoices: sum(rows, "invoices"), revenue: sum(rows, "revenue"), invoiced: sum(rows, "invoiced"), received: sum(rows, "received"), outstanding: sum(rows, "outstanding") }, notes: [REVENUE_NOTE] };
  }

  if (type === "service_revenue") {
    const rows = await all(`SELECT COALESCE(s.name,'Custom / other') AS service, COUNT(DISTINCT t.id) invoices, SUM(i.quantity) qty, SUM(i.taxable_value) revenue, SUM(i.cgst+i.sgst+i.igst) gst
        FROM tax_invoice_items i JOIN tax_invoices t ON t.id=i.invoice_id LEFT JOIN services s ON s.id=i.service_id WHERE t.status='issued' AND ${range("t.invoice_date")} GROUP BY s.id ORDER BY revenue DESC`, p.from, p.to);
    const total = sum(rows, "revenue");
    const out = rows.map((r) => ({ ...r, share: pct(r.revenue, total) }));
    return { ...base, subtitle: period, columns: [text("service", "Service"), num("invoices", "Invoices"), num("qty", "Quantity"), money("revenue", "Revenue (excl. GST)"), money("gst", "GST"), { key: "share", label: "Share of revenue", type: "percent" }], rows: out,
      totals: { service: "Total", invoices: null, qty: sum(rows, "qty"), revenue: total, gst: sum(rows, "gst"), share: 100 }, notes: ["Built from invoice line items, before credit and debit notes (which aren't tied to a service)."] };
  }

  if (type === "outstanding") {
    const rows = (await all(`SELECT t.invoice_number AS invoice, c.name AS client, t.invoice_date, t.due_date, t.grand_total+t.adjustment_total AS net_total, t.amount_paid AS received, t.balance
        FROM tax_invoices t JOIN clients c ON c.id=t.client_id WHERE t.status='issued' AND t.balance > 0 ORDER BY t.due_date IS NULL, t.due_date, t.invoice_date`)).map((r) => ({ ...r, days_overdue: r.due_date && r.due_date < p.today ? Math.round((Date.parse(p.today) - Date.parse(r.due_date)) / 86400000) : 0 }));
    return { ...base, subtitle: `As of ${p.today}`, columns: [text("invoice", "Invoice"), text("client", "Client"), dte("invoice_date", "Invoice date"), dte("due_date", "Due date"), num("days_overdue", "Days overdue"), money("net_total", "Invoice total"), money("received", "Received"), money("balance", "Balance")], rows,
      totals: { invoice: "Total", net_total: sum(rows, "net_total"), received: sum(rows, "received"), balance: sum(rows, "balance") }, notes: ["Invoice total includes credit and debit notes."] };
  }

  if (type === "paid_invoices" || type === "unpaid_invoices") {
    const paid = type === "paid_invoices";
    const rows = await all(`SELECT t.invoice_number AS invoice, c.name AS client, t.invoice_date, t.due_date, t.grand_total+t.adjustment_total AS net_total, t.amount_paid AS received, t.balance, t.payment_status AS status,
          (SELECT MAX(payment_date) FROM payments WHERE tax_invoice_id=t.id AND status='recorded') AS last_payment
        FROM tax_invoices t JOIN clients c ON c.id=t.client_id WHERE t.status='issued' AND t.payment_status ${paid ? "= 'paid'" : "IN ('unpaid','partial')"} AND ${range("t.invoice_date")} ORDER BY t.invoice_date DESC, t.id DESC`, p.from, p.to);
    const cols = paid ? [text("invoice", "Invoice"), text("client", "Client"), dte("invoice_date", "Invoice date"), dte("last_payment", "Last payment"), money("net_total", "Invoice total"), money("received", "Received")]
      : [text("invoice", "Invoice"), text("client", "Client"), dte("invoice_date", "Invoice date"), dte("due_date", "Due date"), text("status", "Status"), money("net_total", "Invoice total"), money("received", "Received"), money("balance", "Balance")];
    return { ...base, subtitle: period, columns: cols, rows, totals: { invoice: "Total", net_total: sum(rows, "net_total"), received: sum(rows, "received"), ...(paid ? {} : { balance: sum(rows, "balance") }) }, notes: ["Filtered by invoice date."] };
  }

  if (type === "lead_conversion") {
    const grp = p.group === "source" ? "source" : "month";
    const key = grp === "source" ? "COALESCE(source,'Not specified')" : `strftime('%Y-%m', created_at, ${p.offset})`;
    const raw = await all(`SELECT ${key} k, COUNT(*) total, SUM(status='converted') converted, SUM(status='lost') lost, SUM(status NOT IN ('converted','lost')) open FROM leads
        WHERE date(created_at, ${p.offset}) >= ?1 AND date(created_at, ${p.offset}) <= ?2 GROUP BY k ORDER BY ${grp === "source" ? "total DESC" : "k"}`, p.from, p.to);
    const rows = (grp === "month" ? monthsBetween(p.from, p.to).map((ym) => raw.find((r) => r.k === ym) ?? { k: ym, total: 0, converted: 0, lost: 0, open: 0 }) : raw).map((r) => ({ label: grp === "month" ? monthLabel(r.k) : r.k, total: r.total, converted: r.converted, lost: r.lost, open: r.open, rate: pct(r.converted, r.total) }));
    const T = { total: sum(rows, "total"), converted: sum(rows, "converted"), lost: sum(rows, "lost"), open: sum(rows, "open") };
    return { ...base, subtitle: `${period} · by lead creation date`, columns: [text("label", grp === "source" ? "Source" : "Month"), num("total", "New leads"), num("converted", "Converted"), num("lost", "Lost"), num("open", "Still open"), { key: "rate", label: "Conversion rate", type: "percent" }], rows,
      totals: { label: "Total", ...T, rate: pct(T.converted, T.total) }, notes: ["Conversion rate = converted ÷ new leads created in the period. Recent leads may still be open."],
      chart: grp === "month" ? { x: "label", kind: "bar", series: [{ key: "total", label: "New leads" }, { key: "converted", label: "Converted" }] } : null };
  }

  if (type === "project_performance") {
    const raw = await all(`SELECT p.name AS project, c.name AS client, p.status, p.start_date, p.expected_completion_date AS deadline, date(p.completed_at, ${p.offset}) AS completed_on, p.project_value AS value,
          (SELECT COUNT(*) FROM project_tasks WHERE project_id=p.id AND status='done') done, (SELECT COUNT(*) FROM project_tasks WHERE project_id=p.id) tasks,
          COALESCE((SELECT SUM(grand_total+adjustment_total) FROM tax_invoices WHERE project_id=p.id AND status='issued'),0) invoiced, COALESCE((SELECT SUM(amount_paid) FROM tax_invoices WHERE project_id=p.id AND status='issued'),0) received
        FROM projects p JOIN clients c ON c.id=p.client_id WHERE date(p.created_at, ${p.offset}) >= ?1 AND date(p.created_at, ${p.offset}) <= ?2 ORDER BY p.created_at DESC`, p.from, p.to);
    const rows = raw.map((r) => {
      const end = r.completed_on ?? p.today;
      const late = r.deadline && end > r.deadline ? Math.round((Date.parse(end) - Date.parse(r.deadline)) / 86400000) : 0;
      return { ...r, status: r.status.replace(/_/g, " ").replace(/^./, (m: string) => m.toUpperCase()), tasks_done: r.tasks ? `${r.done}/${r.tasks}` : "—", days_late: late };
    });
    return { ...base, subtitle: `${period} · projects created in the period`, columns: [text("project", "Project"), text("client", "Client"), text("status", "Status"), dte("start_date", "Start"), dte("deadline", "Deadline"), dte("completed_on", "Completed"), num("days_late", "Days late"), text("tasks_done", "Tasks done"), money("value", "Value"), money("invoiced", "Invoiced"), money("received", "Received")], rows,
      totals: { project: "Total", value: sum(rows, "value"), invoiced: sum(rows, "invoiced"), received: sum(rows, "received") }, notes: ["Days late = days past the deadline (to today for projects still open, to the completion date for finished ones)."] };
  }

  if (type === "monthly_expenses") {
    if (p.group === "category") {
      const rows = await all(`SELECT category, COUNT(*) n, SUM(amount) amount FROM expenses WHERE ${range("expense_date")} GROUP BY category ORDER BY amount DESC`, p.from, p.to);
      const total = sum(rows, "amount");
      return { ...base, subtitle: `${period} · by category`, columns: [text("category", "Category"), num("n", "Entries"), money("amount", "Amount"), { key: "share", label: "Share", type: "percent" }], rows: rows.map((r) => ({ ...r, share: pct(r.amount, total) })), totals: { category: "Total", n: sum(rows, "n"), amount: total, share: 100 }, notes: [] };
    }
    const raw = await all(`SELECT substr(expense_date,1,7) ym, COUNT(*) n, SUM(amount) amount FROM expenses WHERE ${range("expense_date")} GROUP BY ym`, p.from, p.to);
    const M = new Map(raw.map((r) => [r.ym, r])); const rows = monthsBetween(p.from, p.to).map((ym) => ({ month: monthLabel(ym), n: M.get(ym)?.n ?? 0, amount: M.get(ym)?.amount ?? 0 }));
    return { ...base, subtitle: `${period} · by month`, columns: [text("month", "Month"), num("n", "Entries"), money("amount", "Amount")], rows, totals: { month: "Total", n: sum(rows, "n"), amount: sum(rows, "amount") }, notes: [], chart: { x: "month", kind: "bar", series: [{ key: "amount", label: "Expenses" }] } };
  }
  return null;
}

// ───────────── CSV ─────────────
const csvCell = (v: any, type: ColType): string => {
  if (v === null || v === undefined || v === "") return "";
  let s: string;
  if (type === "money") s = (v / 100).toFixed(2);
  else if (type === "percent") s = String(v);
  else if (type === "number") s = String(v);
  else s = String(v);
  // Spreadsheet formula injection: text that starts with = + - @ is treated as a formula by Excel/Sheets.
  if ((type === "text" || type === "date") && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(r: Report, business: string): string {
  const lines: string[] = [[`${business} — ${r.title}`].map((x) => csvCell(x, "number")).join(","), [r.subtitle].map((x) => csvCell(x, "number")).join(","), ""];
  lines.push(r.columns.map((c) => csvCell(c.label + (c.type === "money" ? " (INR)" : ""), "number")).join(","));
  for (const row of r.rows) lines.push(r.columns.map((c) => csvCell(row[c.key], c.type)).join(","));
  if (r.totals) lines.push(r.columns.map((c) => csvCell(r.totals![c.key], c.type)).join(","));
  if (r.notes.length) { lines.push(""); r.notes.forEach((n) => lines.push(csvCell(n, "number"))); }
  return "\uFEFF" + lines.join("\r\n") + "\r\n"; // BOM so Excel reads UTF-8 (₹, names) correctly
}
