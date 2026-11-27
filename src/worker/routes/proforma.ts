import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { activityStmt, addDays, audit, auditStmt, fail, likeTerm, optStr, pageParams, parseBody } from "../lib/util";
import { computeLines, docSchema, loadBusiness, resolveSupply, supplierOf, customerSnapshot, allocateNumber, clock, type Item } from "../lib/invoicing";
import { stateCodeFor } from "../lib/gst";
import { requireAdmin } from "../middleware";
import { proformaPdf, pdfResponse } from "../lib/docs";
import { emailConfigured, sendEmail } from "../lib/email";
import { createTaxInvoiceDraft } from "./tax-invoices";

const proforma = new Hono<AppContext>();
proforma.use("*", requireAdmin);

const OPEN = ["draft", "sent", "accepted"];
const LIST = `SELECT p.*, c.name AS client_name, c.business_name AS client_business FROM proforma_invoices p JOIN clients c ON c.id = p.client_id`;
const display = (p: any, today: string) => ({ ...p, display_status: ["draft", "sent"].includes(p.status) && p.valid_until && p.valid_until < today ? "expired" : p.status });

async function prepare(c: Context<AppContext>, b: z.output<typeof docSchema>) {
  const client = await c.env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(b.client_id).first<any>();
  if (!client) return fail(400, "Selected client does not exist");
  if (client.status === "archived") return fail(400, "Archived clients can't be invoiced");
  const biz = await loadBusiness(c.env.DB);
  const place = resolveSupply(supplierOf(biz), client, b.place_of_supply_code);
  const { results, totals } = computeLines(b.items, place.supply, (biz.round_off_invoice ?? "1") === "1");
  return { client, biz, place, results, totals };
}

const headerBind = (b: z.output<typeof docSchema>, p: Awaited<ReturnType<typeof prepare>>, validUntil: string | null) =>
  [b.date, validUntil, p.place.supply, p.place.name, JSON.stringify(customerSnapshot(p.client, p.place)), p.totals.subtotal, p.totals.discount_total, p.totals.taxable_total, p.totals.cgst_total, p.totals.sgst_total,
    p.totals.igst_total, p.totals.tax_total, p.totals.round_off, p.totals.grand_total, b.payment_terms, b.notes, b.terms];

const itemStmt = (db: D1Database, it: Item, r: ReturnType<typeof computeLines>["results"][number], i: number, where: string, whereArg: unknown) =>
  db.prepare(`INSERT INTO proforma_invoice_items (invoice_id, service_id, description, sac_code, quantity, unit_price, discount, tax_rate, tax_treatment, taxable_value, tax_amount, line_total, position)
              SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM proforma_invoices WHERE ${where}`)
    .bind(it.service_id, it.description, it.sac_code, it.quantity, it.unit_price, it.discount, it.tax_rate, it.tax_treatment, r.taxable_value, r.tax, r.line_total, i, whereArg);

proforma.get("/", async (c) => {
  const { today } = await clock(c);
  const { page, pageSize, offset } = pageParams(c);
  const where: string[] = []; const args: (string | number)[] = [];
  const st = c.req.query("status");
  if (st === "expired") where.push(`p.status IN ('draft','sent') AND p.valid_until < '${today}'`); else if (st) { where.push("p.status = ?"); args.push(st); }
  const client = Number(c.req.query("client_id")); if (client) { where.push("p.client_id = ?"); args.push(client); }
  const from = c.req.query("from"), to = c.req.query("to");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push("p.issue_date >= ?"); args.push(from); }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push("p.issue_date <= ?"); args.push(to); }
  const q = c.req.query("q")?.trim();
  if (q) { const t = likeTerm(q); where.push("(p.invoice_number LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR c.business_name LIKE ? ESCAPE '\\')"); args.push(t, t, t); }
  const W = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`${LIST} ${W} ORDER BY p.issue_date DESC, p.id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM proforma_invoices p JOIN clients c ON c.id = p.client_id ${W}`).bind(...args),
  ]);
  return c.json({ invoices: (rows.results as any[]).map((r) => display(r, today)), total: (total.results[0] as any).n, page, pageSize });
});

proforma.post("/", async (c) => {
  const me = c.get("user");
  const b = await parseBody(c, docSchema);
  const p = await prepare(c, b);
  const validity = Number(p.biz.proforma_validity_days || 15);
  const validUntil = b.due_date ?? addDays(b.date, validity);
  if (validUntil < b.date) return fail(400, "“Valid until” can't be before the issue date");
  const number = await allocateNumber(c.env.DB, {
    docType: "proforma", date: b.date, prefix: p.biz.proforma_prefix || "PI", guardSql: "1=1", guardArgs: [],
    build: (num) => [
      c.env.DB.prepare(`INSERT INTO proforma_invoices (invoice_number, client_id, issue_date, valid_until, supply_type, place_of_supply, customer_snapshot, subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total, tax_total, round_off, grand_total, payment_terms, notes, terms, created_by)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(num, b.client_id, ...headerBind(b, p, validUntil), me.id),
      ...b.items.map((it, i) => itemStmt(c.env.DB, it, p.results[i], i, "invoice_number = ?", num)),
    ],
  });
  const row = await c.env.DB.prepare("SELECT id FROM proforma_invoices WHERE invoice_number = ?").bind(number).first<{ id: number }>();
  await c.env.DB.batch([
    activityStmt(c.env.DB, "client", b.client_id, "proforma_created", `Proforma invoice ${number} created`, null, me.id),
    auditStmt(c, "proforma.created", "proforma_invoice", row!.id, { number, total: p.totals.grand_total }),
  ]);
  return c.json({ id: row!.id, invoice_number: number }, 201);
});

proforma.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const { today } = await clock(c);
  const inv = await c.env.DB.prepare(`${LIST} WHERE p.id = ?`).bind(id).first<any>();
  if (!inv) return fail(404, "Proforma invoice not found");
  const [items, advances, client, tax] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT * FROM proforma_invoice_items WHERE invoice_id = ? ORDER BY position, id").bind(id),
    c.env.DB.prepare("SELECT id, amount, payment_date, method, transaction_id, status, tax_invoice_id FROM payments WHERE proforma_invoice_id = ? ORDER BY payment_date, id").bind(id),
    c.env.DB.prepare("SELECT id, name, business_name, contact_person, billing_address, city, state, state_code, pin_code, gstin, email, phone, status FROM clients WHERE id = ?").bind(inv.client_id),
    c.env.DB.prepare("SELECT id, invoice_number, status FROM tax_invoices WHERE id = ?").bind(inv.converted_tax_invoice_id ?? 0),
  ]);
  const advance = (advances.results as any[]).filter((a) => a.status === "recorded" && !a.tax_invoice_id).reduce((s, a) => s + a.amount, 0);
  return c.json({ invoice: display(inv, today), items: items.results, advances: advances.results, advance_received: advance, client: client.results[0], tax_invoice: tax.results[0] ?? null, email_configured: emailConfigured(c.env) });
});

proforma.put("/:id", async (c) => {
  const id = Number(c.req.param("id")), me = c.get("user");
  const cur = await c.env.DB.prepare("SELECT * FROM proforma_invoices WHERE id = ?").bind(id).first<any>();
  if (!cur) return fail(404, "Proforma invoice not found");
  if (!["draft", "sent"].includes(cur.status)) return fail(409, `A ${cur.status} proforma invoice can't be edited`);
  const b = await parseBody(c, docSchema);
  if (b.client_id !== cur.client_id && (await c.env.DB.prepare("SELECT 1 FROM payments WHERE proforma_invoice_id=? AND status='recorded'").bind(id).first())) return fail(409, "Advance payments are recorded against this proforma, so its client can't change");
  const p = await prepare(c, b);
  const validUntil = b.due_date ?? cur.valid_until;
  if (validUntil && validUntil < b.date) return fail(400, "“Valid until” can't be before the issue date");
  const guard = "id = ? AND status IN ('draft','sent')";
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE proforma_invoices SET client_id=?, issue_date=?, valid_until=?, supply_type=?, place_of_supply=?, customer_snapshot=?, subtotal=?, discount_total=?, taxable_total=?, cgst_total=?, sgst_total=?, igst_total=?,
                      tax_total=?, round_off=?, grand_total=?, payment_terms=?, notes=?, terms=?, updated_at=? WHERE ${guard}`).bind(b.client_id, ...headerBind(b, p, validUntil), new Date().toISOString(), id),
    c.env.DB.prepare(`DELETE FROM proforma_invoice_items WHERE invoice_id = ? AND EXISTS (SELECT 1 FROM proforma_invoices WHERE ${guard})`).bind(id, id),
    ...b.items.map((it, i) => itemStmt(c.env.DB, it, p.results[i], i, guard, id)),
    activityStmt(c.env.DB, "client", b.client_id, "proforma_updated", `Proforma invoice ${cur.invoice_number} updated`, null, me.id),
    auditStmt(c, "proforma.updated", "proforma_invoice", id, { total: p.totals.grand_total }),
  ]);
  return c.json({ ok: true });
});

proforma.post("/:id/status", async (c) => {
  const id = Number(c.req.param("id"));
  const b = await parseBody(c, z.object({ status: z.enum(["sent", "accepted", "cancelled"]) }));
  const cur = await c.env.DB.prepare("SELECT * FROM proforma_invoices WHERE id = ?").bind(id).first<any>();
  if (!cur) return fail(404, "Proforma invoice not found");
  if (!OPEN.includes(cur.status)) return fail(409, `A ${cur.status} proforma invoice can't change status`);
  if (b.status === "cancelled" && (await c.env.DB.prepare("SELECT 1 FROM payments WHERE proforma_invoice_id=? AND status='recorded'").bind(id).first())) return fail(409, "Advance payments are recorded against this proforma. Void them first.");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE proforma_invoices SET status=?, updated_at=? WHERE id=?").bind(b.status, new Date().toISOString(), id),
    activityStmt(c.env.DB, "client", cur.client_id, "proforma_status", `Proforma ${cur.invoice_number} marked ${b.status}`, null, c.get("user").id),
    auditStmt(c, "proforma.status", "proforma_invoice", id, { from: cur.status, to: b.status }),
  ]);
  return c.json({ ok: true });
});

proforma.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const cur = await c.env.DB.prepare("SELECT * FROM proforma_invoices WHERE id = ?").bind(id).first<any>();
  if (!cur) return fail(404, "Proforma invoice not found");
  if (cur.status !== "draft") return fail(409, "Only draft proforma invoices can be deleted. Cancel it instead.");
  if (await c.env.DB.prepare("SELECT 1 FROM payments WHERE proforma_invoice_id=?").bind(id).first()) return fail(409, "Payments are linked to this proforma invoice");
  await c.env.DB.batch([c.env.DB.prepare("DELETE FROM proforma_invoices WHERE id=? AND status='draft'").bind(id), auditStmt(c, "proforma.deleted", "proforma_invoice", id, { number: cur.invoice_number })]);
  return c.json({ ok: true });
});

// Explicit, validated conversion. Creates a DRAFT tax invoice the admin then reviews and issues.
proforma.post("/:id/convert", async (c) => {
  const id = Number(c.req.param("id"));
  const b = await parseBody(c, z.object({ confirm: z.literal(true, { error: "Confirm the conversion to continue" }), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish() }));
  const cur = await c.env.DB.prepare("SELECT * FROM proforma_invoices WHERE id = ?").bind(id).first<any>();
  if (!cur) return fail(404, "Proforma invoice not found");
  if (cur.status === "converted") return fail(409, "This proforma invoice has already been converted");
  if (cur.status === "cancelled") return fail(409, "A cancelled proforma invoice can't be converted");
  const items = (await c.env.DB.prepare("SELECT * FROM proforma_invoice_items WHERE invoice_id = ? ORDER BY position, id").bind(id).all<any>()).results;
  const { today } = await clock(c);
  const draftId = await createTaxInvoiceDraft(c, {
    client_id: cur.client_id, project_id: null, date: b.date ?? today, due_date: null, place_of_supply_code: stateCodeFor(cur.place_of_supply), payment_terms: cur.payment_terms, notes: cur.notes, terms: cur.terms, reverse_charge: false,
    items: items.map((r: any) => ({ service_id: r.service_id, description: r.description, sac_code: r.sac_code, quantity: r.quantity, unit_price: r.unit_price, discount: r.discount, tax_rate: r.tax_rate, tax_treatment: r.tax_treatment })),
  }, id);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE proforma_invoices SET status='converted', converted_tax_invoice_id=?, updated_at=? WHERE id=? AND status IN ('draft','sent','accepted')").bind(draftId, new Date().toISOString(), id),
    activityStmt(c.env.DB, "client", cur.client_id, "proforma_converted", `Proforma ${cur.invoice_number} converted to a draft tax invoice`, null, c.get("user").id),
    auditStmt(c, "proforma.converted", "proforma_invoice", id, { tax_invoice_id: draftId }),
  ]);
  return c.json({ tax_invoice_id: draftId }, 201);
});

proforma.get("/:id/pdf", async (c) => {
  const r = await proformaPdf(c.env, Number(c.req.param("id")));
  if (!r) return fail(404, "Proforma invoice not found");
  return pdfResponse(r.bytes, r.filename, c.req.query("download") === "1");
});

proforma.post("/:id/email", async (c) => {
  const id = Number(c.req.param("id"));
  if (!emailConfigured(c.env)) return fail(400, "Email sending isn't configured. Add RESEND_API_KEY and EMAIL_FROM (see the README).");
  const b = await parseBody(c, z.object({ to: z.string().email().max(200), message: optStr(2000) }));
  const inv = await c.env.DB.prepare("SELECT * FROM proforma_invoices WHERE id = ?").bind(id).first<any>();
  const pdf = inv && (await proformaPdf(c.env, id));
  if (!inv || !pdf) return fail(404, "Proforma invoice not found");
  const biz = await loadBusiness(c.env.DB);
  const ok = await sendEmail(c.env, b.to, `Proforma invoice ${inv.invoice_number} from ${biz.agency_name || "Webjal Studios"}`, [b.message ?? "Please find your proforma invoice attached.", "This is a proforma invoice, not a tax invoice."], undefined, [{ filename: pdf.filename, bytes: pdf.bytes }]);
  if (!ok) return fail(400, "The email provider rejected the message. Check the sender domain and API key.");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE proforma_invoices SET status = CASE WHEN status='draft' THEN 'sent' ELSE status END, updated_at=? WHERE id=?").bind(new Date().toISOString(), id),
    activityStmt(c.env.DB, "client", inv.client_id, "proforma_emailed", `Proforma ${inv.invoice_number} emailed to ${b.to}`, null, c.get("user").id),
    auditStmt(c, "proforma.emailed", "proforma_invoice", id, { to: b.to }),
  ]);
  return c.json({ ok: true });
});

export default proforma;
