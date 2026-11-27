import { Hono } from "hono";
import type { AppContext } from "../types";
import { addDays, fuSql, getSetting, nowLocal, todayIn, tzOffsetMinutes } from "../lib/util";

const dashboard = new Hono<AppContext>();

const monthKey = (d: string) => d.slice(0, 7);
function lastMonths(today: string, n: number): string[] {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}
const prevMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };

dashboard.get("/", async (c) => {
  const db = c.env.DB;
  const me = c.get("user");
  const admin = me.role === "super_admin";
  const tz = await getSetting(db, "timezone", "Asia/Kolkata");
  const today = todayIn(tz);
  const off = `'${tzOffsetMinutes(tz) >= 0 ? "+" : "-"}${Math.abs(tzOffsetMinutes(tz))} minutes'`; // integer from Intl, safe to inline
  const month = monthKey(today);
  const months12 = lastMonths(today, 12);
  const months6 = months12.slice(6);
  const next7 = addDays(today, 7);

  const leadScope = admin ? "" : `AND assigned_to = ${me.id}`;
  const fuScope = admin ? "" : `AND assigned_to = ${me.id}`;
  const projScope = admin ? "" : `AND assigned_to = ${me.id}`;
  const fu = fuSql(nowLocal(tz).date, nowLocal(tz).time);

  const stmts = [
    /*0*/ db.prepare(`SELECT COUNT(*) total, SUM(strftime('%Y-%m', created_at, ${off}) = ?) new_month,
                       SUM(status='converted') converted, SUM(status='lost') lost FROM leads WHERE 1=1 ${leadScope}`).bind(month),
    /*1*/ db.prepare(`SELECT status, COUNT(*) n FROM leads WHERE 1=1 ${leadScope} GROUP BY status`),
    /*2*/ db.prepare(`SELECT strftime('%Y-%m', created_at, ${off}) ym, COUNT(*) n, SUM(status='converted') conv FROM leads
                       WHERE strftime('%Y-%m', created_at, ${off}) >= ? ${leadScope} GROUP BY ym`).bind(months6[0]),
    /*3*/ db.prepare(`SELECT status, COUNT(*) n FROM projects WHERE 1=1 ${projScope} GROUP BY status`),
    /*4*/ db.prepare(`SELECT COUNT(*) FILTER (WHERE ${fu.today}) today, COUNT(*) FILTER (WHERE ${fu.upcoming}) upcoming,
                       COUNT(*) FILTER (WHERE ${fu.overdue}) overdue FROM followups f WHERE ${fu.open} ${fuScope.replace("assigned_to", "f.assigned_to")}`),
    /*5*/ db.prepare(`SELECT f.id, f.title, f.due_date, f.due_time, f.type, f.priority, f.contact_person, f.company_name, f.lead_id, f.client_id,
                       CASE WHEN ${fu.overdue} THEN 'overdue' WHEN f.due_date = ?1 THEN 'today' ELSE 'upcoming' END bucket
                       FROM followups f WHERE ${fu.open} AND f.due_date <= ?2 ${fuScope.replace("assigned_to", "f.assigned_to")}
                       ORDER BY f.due_date, f.due_time IS NULL, f.due_time LIMIT 12`).bind(today, next7),
    /*6*/ db.prepare(`SELECT a.id, a.entity_type, a.entity_id, a.type, a.title, a.description, a.created_at, u.name user_name
                       FROM activities a LEFT JOIN users u ON u.id = a.user_id
                       WHERE a.type NOT IN ('note','followup_scheduled') ${admin ? "" : `AND a.user_id = ${me.id}`}
                       ORDER BY a.created_at DESC, a.id DESC LIMIT 12`),
    /*7*/ db.prepare(admin ? "SELECT COUNT(*) total, SUM(status='active') active FROM clients WHERE status <> 'archived'"
                            : `SELECT COUNT(*) total, SUM(c.status='active') active FROM clients c WHERE c.status <> 'archived' AND
                               (EXISTS (SELECT 1 FROM projects p WHERE p.client_id=c.id AND p.assigned_to=${me.id})
                                OR EXISTS (SELECT 1 FROM leads l WHERE l.id=c.source_lead_id AND l.assigned_to=${me.id}))`),
  ];
  if (admin) {
    stmts.push(
      /*8*/ db.prepare(`SELECT COALESCE(SUM(taxable_total + adjustment_taxable),0) total, COALESCE(SUM(CASE WHEN substr(invoice_date,1,7)=? THEN taxable_total + adjustment_taxable END),0) month_rev,
                         COALESCE(SUM(balance),0) pending, COUNT(*) FILTER (WHERE balance > 0) pending_count
                         FROM tax_invoices WHERE status='issued'`).bind(month),
      /*9*/ db.prepare(`SELECT COALESCE(SUM(amount),0) total, COALESCE(SUM(CASE WHEN substr(payment_date,1,7)=? THEN amount END),0) month_cash
                         FROM payments WHERE status='recorded'`).bind(month),
      /*10*/ db.prepare(`SELECT COALESCE(SUM(amount),0) total, COALESCE(SUM(CASE WHEN substr(expense_date,1,7)=? THEN amount END),0) month_exp FROM expenses`).bind(month),
      /*11*/ db.prepare(`SELECT substr(invoice_date,1,7) ym, SUM(taxable_total + adjustment_taxable) rev FROM tax_invoices WHERE status='issued' AND substr(invoice_date,1,7) >= ? GROUP BY ym`).bind(months12[0]),
      /*12*/ db.prepare(`SELECT substr(payment_date,1,7) ym, SUM(amount) cash FROM payments WHERE status='recorded' AND substr(payment_date,1,7) >= ? GROUP BY ym`).bind(months12[0]),
      /*13*/ db.prepare(`SELECT substr(invoice_date,1,4) yr, SUM(taxable_total + adjustment_taxable) rev FROM tax_invoices WHERE status='issued' GROUP BY yr ORDER BY yr DESC LIMIT 5`),
      /*14*/ db.prepare(`SELECT p.id, p.amount, p.payment_date, p.method, c.name client_name, t.invoice_number FROM payments p
                          JOIN clients c ON c.id=p.client_id LEFT JOIN tax_invoices t ON t.id=p.tax_invoice_id WHERE p.status='recorded'
                          ORDER BY p.payment_date DESC, p.id DESC LIMIT 5`),
      /*15*/ db.prepare(`SELECT t.id, t.invoice_number, t.invoice_date, t.due_date, t.grand_total, t.amount_paid, t.balance, c.name client_name FROM tax_invoices t
                          JOIN clients c ON c.id=t.client_id WHERE t.status='issued' AND t.balance > 0 ORDER BY t.invoice_date LIMIT 5`),
    );
  }
  const r = await db.batch(stmts);
  const one = (i: number) => (r[i].results[0] ?? {}) as Record<string, number>;
  const rows = (i: number) => r[i].results as Record<string, any>[];

  const L = one(0);
  const byStatus = (i: number) => Object.fromEntries(rows(i).map((x) => [x.status, x.n]));
  const proj = byStatus(3);
  const projectsActive = (proj.not_started ?? 0) + (proj.in_progress ?? 0) + (proj.waiting_for_client ?? 0) + (proj.under_review ?? 0);
  const F = one(4);
  const leadMonthly = months6.map((ym) => {
    const m = rows(2).find((x) => x.ym === ym);
    return { month: ym, new: m?.n ?? 0, converted: m?.conv ?? 0 };
  });

  const base = {
    role: me.role, today, timezone: tz,
    stats: {
      total_leads: L.total ?? 0, new_leads_month: L.new_month ?? 0,
      total_clients: one(7).total ?? 0, active_clients: one(7).active ?? 0,
      active_projects: projectsActive, completed_projects: proj.completed ?? 0,
    },
    leads: {
      new_month: L.new_month ?? 0, converted: L.converted ?? 0, lost: L.lost ?? 0,
      conversion_rate: L.total ? Math.round(((L.converted ?? 0) / L.total) * 1000) / 10 : 0,
      by_status: byStatus(1), monthly: leadMonthly,
    },
    projects: { active: projectsActive, completed: proj.completed ?? 0, pending: proj.not_started ?? 0, on_hold: proj.on_hold ?? 0, by_status: proj },
    followups: { today: F.today ?? 0, upcoming: F.upcoming ?? 0, overdue: F.overdue ?? 0, items: rows(5) },
    activities: rows(6),
  };
  if (!admin) return c.json({ ...base, finance: null });

  const revMap = new Map(rows(11).map((x) => [x.ym as string, x.rev as number]));
  const cashMap = new Map(rows(12).map((x) => [x.ym as string, x.cash as number]));
  const monthly = months12.map((ym) => ({ month: ym, revenue: revMap.get(ym) ?? 0, received: cashMap.get(ym) ?? 0 }));
  const yearly = rows(13).map((x) => ({ year: x.yr, revenue: x.rev })).reverse();
  const thisM = revMap.get(month) ?? 0, lastM = revMap.get(prevMonth(month)) ?? 0;
  const year = today.slice(0, 4);
  const thisY = yearly.find((y) => y.year === year)?.revenue ?? 0;
  const lastY = yearly.find((y) => y.year === String(Number(year) - 1))?.revenue ?? 0;
  const A = one(8), P = one(9), E = one(10);
  return c.json({
    ...base,
    finance: {
      // Revenue = taxable value of issued tax invoices (excludes GST). Cash received is tracked separately.
      total_revenue: A.total ?? 0, monthly_revenue: A.month_rev ?? 0,
      cash_received: P.total ?? 0, cash_received_month: P.month_cash ?? 0,
      pending_payments: A.pending ?? 0, pending_invoice_count: A.pending_count ?? 0,
      total_expenses: E.total ?? 0, monthly_expenses: E.month_exp ?? 0,
      monthly, yearly, comparison: { this_month: thisM, last_month: lastM, this_year: thisY, last_year: lastY },
      recent_payments: rows(14), pending_invoices: rows(15),
    },
  });
});

export default dashboard;
