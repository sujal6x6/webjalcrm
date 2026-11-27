import { files } from "../lib/files";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { activityStmt, audit, auditStmt, fail, GSTIN_RE, likeTerm, optStr, pageParams, parseBody, reqStr } from "../lib/util";
import {
  PAY_STATUS_SQL, allocateNumber, auditIf, clock, computeLines, customerSnapshot, docSchema, itemSchema, loadBusiness, recomputePaid, resolveSupply, supplierOf, syncProjectPayment, type Item,
} from "../lib/invoicing";
import { amountInWords, fyStart, fiscalYear } from "../lib/gst";
import { requireAdmin } from "../middleware";
import { notePdf, pdfResponse, taxInvoicePdf } from "../lib/docs";
import { emailConfigured, sendEmail } from "../lib/email";

const tax = new Hono<AppContext>();
tax.use("*", requireAdmin);

type DocInput = z.output<typeof docSchema>;
const LIST = `SELECT t.*, c.name AS client_name, c.business_name AS client_business FROM tax_invoices t JOIN clients c ON c.id = t.client_id`;

async function prepare(c: Context<AppContext>, b: DocInput) {
  const db = c.env.DB;
  const client = await db.prepare("SELECT * FROM clients WHERE id = ?").bind(b.client_id).first<any>();
  if (!client) return fail(400, "Selected client does not exist");
  if (client.status === "archived") return fail(400, "Archived clients can't be invoiced");
  if (b.project_id != null) {
    const pr = await db.prepare("SELECT client_id FROM projects WHERE id = ?").bind(b.project_id).first<{ client_id: number }>();
    if (!pr) return fail(400, "Selected project does not exist");
    if (pr.client_id !== b.client_id) return fail(400, "That project belongs to a different client");
  }
  const biz = await loadBusiness(db);
  const place = resolveSupply(supplierOf(biz), client, b.place_of_supply_code);
  const { results, totals } = computeLines(b.items, place.supply, (biz.round_off_invoice ?? "1") === "1");
  return { client, biz, place, results, totals };
}

const itemInsert = (db: D1Database, it: Item, r: ReturnType<typeof computeLines>["results"][number], i: number, whereSql: string, whereArg: unknown) =>
  db.prepare(`INSERT INTO tax_invoice_items (invoice_id, service_id, description, sac_code, quantity, unit_price, discount, tax_rate, tax_treatment, taxable_value, cgst, sgst, igst, line_total, position)
              SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM tax_invoices WHERE ${whereSql}`)
    .bind(it.service_id, it.description, it.sac_code, it.quantity, it.unit_price, it.discount, it.tax_rate, it.tax_treatment, r.taxable_value, r.cgst, r.sgst, r.igst, r.line_total, i, whereArg);

const totalsBind = (p: Awaited<ReturnType<typeof prepare>>) => [p.totals.subtotal, p.totals.discount_total, p.totals.taxable_total, p.totals.cgst_total, p.totals.sgst_total, p.totals.igst_total, p.totals.tax_total, p.totals.round_off, p.totals.grand_total];

/** Creates a draft (no legal number yet). Shared with the proforma → tax invoice conversion. */
export async function createTaxInvoiceDraft(c: Context<AppContext>, b: DocInput, proformaId: number | null): Promise<number> {
  const p = await prepare(c, b);
  const tmp = `DRAFT-${crypto.randomUUID().slice(0, 12)}`;
  const r = await c.env.DB.prepare(
    `INSERT INTO tax_invoices (invoice_number, client_id, project_id, proforma_invoice_id, invoice_date, due_date, status, supply_type, place_of_supply, place_of_supply_code,
       subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total, tax_total, round_off, grand_total, payment_terms, notes, terms, reverse_charge, created_by)
     VALUES (?,?,?,?,?,?, 'draft', ?,?,?, ?,?,?,?,?,?,?,?,?, ?,?,?,?,?)`,
  ).bind(tmp, b.client_id, b.project_id, proformaId, b.date, b.due_date, p.place.supply, p.place.name, p.place.code, ...totalsBind(p),
    b.payment_terms ?? p.biz.default_payment_terms ?? null, b.notes, b.terms ?? p.biz.default_invoice_terms ?? null, b.reverse_charge ? 1 : 0, c.get("user").id).run();
  const id = r.meta.last_row_id as number;
  try { await c.env.DB.batch(b.items.map((it, i) => itemInsert(c.env.DB, it, p.results[i], i, "id = ?", id))); }
  catch (e) { await c.env.DB.prepare("DELETE FROM tax_invoices WHERE id = ?").bind(id).run(); throw e; }
  await audit(c, "tax_invoice.draft_created", "tax_invoice", id, { client_id: b.client_id, total: p.totals.grand_total, from_proforma: proformaId });
  return id;
}

// ───────────── Lists ─────────────
tax.get("/summary", async (c) => {
  const { today } = await clock(c);
  const month = today.slice(0, 7);
  const r = await c.env.DB.prepare(
    `SELECT COUNT(*) FILTER (WHERE status='draft') drafts, COUNT(*) FILTER (WHERE status='issued') issued,
            COALESCE(SUM(taxable_total + adjustment_taxable) FILTER (WHERE status='issued'),0) revenue,
            COALESCE(SUM(taxable_total + adjustment_taxable) FILTER (WHERE status='issued' AND substr(invoice_date,1,7)=?1),0) revenue_month,
            COALESCE(SUM(balance) FILTER (WHERE status='issued' AND balance > 0),0) outstanding,
            COALESCE(SUM(balance) FILTER (WHERE status='issued' AND balance > 0 AND due_date IS NOT NULL AND due_date < ?2),0) overdue,
            COUNT(*) FILTER (WHERE status='issued' AND balance > 0 AND due_date IS NOT NULL AND due_date < ?2) overdue_count
       FROM tax_invoices`).bind(month, today).first();
  return c.json(r);
});

tax.get("/notes", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.note_type, n.note_number, n.note_date, n.grand_total, n.reason, i.invoice_number, i.id AS invoice_id, c.name AS client_name
       FROM credit_debit_notes n JOIN tax_invoices i ON i.id = n.tax_invoice_id JOIN clients c ON c.id = n.client_id ORDER BY n.note_date DESC, n.id DESC LIMIT 200`).all();
  return c.json({ notes: results });
});

tax.get("/", async (c) => {
  const { today } = await clock(c);
  const { page, pageSize, offset } = pageParams(c);
  const where: string[] = []; const args: (string | number)[] = [];
  const st = c.req.query("status"); if (st) { where.push("t.status = ?"); args.push(st); }
  const ps = c.req.query("payment_status"); if (ps) { where.push("t.status = 'issued' AND t.payment_status = ?"); args.push(ps); }
  if (c.req.query("has_balance") === "1") where.push("t.status = 'issued' AND t.balance > 0");
  if (c.req.query("overdue") === "1") where.push(`t.status='issued' AND t.balance > 0 AND t.due_date IS NOT NULL AND t.due_date < '${today}'`);
  const client = Number(c.req.query("client_id")); if (client) { where.push("t.client_id = ?"); args.push(client); }
  const project = Number(c.req.query("project_id")); if (project) { where.push("t.project_id = ?"); args.push(project); }
  const from = c.req.query("from"), to = c.req.query("to");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push("t.invoice_date >= ?"); args.push(from); }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push("t.invoice_date <= ?"); args.push(to); }
  const q = c.req.query("q")?.trim();
  if (q) { const t = likeTerm(q); where.push("(t.invoice_number LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR c.business_name LIKE ? ESCAPE '\\')"); args.push(t, t, t); }
  const W = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`${LIST} ${W} ORDER BY t.invoice_date DESC, t.id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM tax_invoices t JOIN clients c ON c.id = t.client_id ${W}`).bind(...args),
  ]);
  const list = (rows.results as any[]).map((r) => ({ ...r, is_overdue: r.status === "issued" && r.balance > 0 && !!r.due_date && r.due_date < today }));
  return c.json({ invoices: list, total: (total.results[0] as any).n, page, pageSize, today });
});

// ───────────── Draft CRUD ─────────────
tax.post("/", async (c) => c.json({ id: await createTaxInvoiceDraft(c, await parseBody(c, docSchema), null) }, 201));

tax.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const { today } = await clock(c);
  const inv = await c.env.DB.prepare(`${LIST} WHERE t.id = ?`).bind(id).first<any>();
  if (!inv) return fail(404, "Invoice not found");
  const db = c.env.DB;
  const [items, payments, notes, trail, client, project, proforma] = await db.batch([
    db.prepare("SELECT * FROM tax_invoice_items WHERE invoice_id = ? ORDER BY position, id").bind(id),
    db.prepare("SELECT id, amount, payment_date, method, transaction_id, status, void_reason, notes, created_at FROM payments WHERE tax_invoice_id = ? ORDER BY payment_date DESC, id DESC").bind(id),
    db.prepare("SELECT id, note_type, note_number, note_date, grand_total, taxable_total, reason FROM credit_debit_notes WHERE tax_invoice_id = ? ORDER BY id").bind(id),
    db.prepare(`SELECT a.id, a.action, a.details, a.created_at, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
                 WHERE (a.entity_type='tax_invoice' AND a.entity_id = ?1) OR (a.entity_type='payment' AND a.entity_id IN (SELECT id FROM payments WHERE tax_invoice_id = ?1))
                 ORDER BY a.id DESC LIMIT 100`).bind(id),
    db.prepare("SELECT id, name, business_name, contact_person, billing_address, city, state, state_code, pin_code, gstin, email, phone, status FROM clients WHERE id = ?").bind(inv.client_id),
    db.prepare("SELECT id, name FROM projects WHERE id = ?").bind(inv.project_id ?? 0),
    db.prepare("SELECT id, invoice_number FROM proforma_invoices WHERE id = ?").bind(inv.proforma_invoice_id ?? 0),
  ]);
  const biz = await loadBusiness(db);
  return c.json({
    invoice: { ...inv, is_overdue: inv.status === "issued" && inv.balance > 0 && !!inv.due_date && inv.due_date < today, net_total: inv.grand_total + inv.adjustment_total },
    items: items.results, payments: payments.results, notes: notes.results, audit: trail.results, client: client.results[0], project: project.results[0] ?? null, proforma: proforma.results[0] ?? null,
    supplier_ready: !!(biz.business_gstin && (biz.business_state_code || biz.business_state) && biz.business_address), email_configured: emailConfigured(c.env), today,
  });
});

tax.put("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const cur = await c.env.DB.prepare("SELECT status FROM tax_invoices WHERE id = ?").bind(id).first<{ status: string }>();
  if (!cur) return fail(404, "Invoice not found");
  if (cur.status !== "draft") return fail(409, "Issued invoices are locked and can't be edited. Use a credit note, debit note or cancellation instead.");
  const b = await parseBody(c, docSchema);
  const p = await prepare(c, b);
  const guard = "id = ? AND status = 'draft'";
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE tax_invoices SET client_id=?, project_id=?, invoice_date=?, due_date=?, supply_type=?, place_of_supply=?, place_of_supply_code=?, subtotal=?, discount_total=?, taxable_total=?, cgst_total=?, sgst_total=?,
                      igst_total=?, tax_total=?, round_off=?, grand_total=?, payment_terms=?, notes=?, terms=?, reverse_charge=?, updated_at=? WHERE ${guard}`)
      .bind(b.client_id, b.project_id, b.date, b.due_date, p.place.supply, p.place.name, p.place.code, ...totalsBind(p), b.payment_terms, b.notes, b.terms, b.reverse_charge ? 1 : 0, new Date().toISOString(), id),
    c.env.DB.prepare(`DELETE FROM tax_invoice_items WHERE invoice_id = ? AND EXISTS (SELECT 1 FROM tax_invoices WHERE ${guard})`).bind(id, id),
    ...b.items.map((it, i) => itemInsert(c.env.DB, it, p.results[i], i, guard, id)),
    auditStmt(c, "tax_invoice.draft_updated", "tax_invoice", id, { total: p.totals.grand_total }),
  ]);
  return c.json({ ok: true });
});

tax.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const cur = await c.env.DB.prepare("SELECT status, proforma_invoice_id FROM tax_invoices WHERE id = ?").bind(id).first<any>();
  if (!cur) return fail(404, "Invoice not found");
  if (cur.status !== "draft") return fail(409, "Only drafts can be deleted. Issued invoices are cancelled, never deleted.");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE proforma_invoices SET status='accepted', converted_tax_invoice_id=NULL WHERE converted_tax_invoice_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM tax_invoices WHERE id = ? AND status = 'draft'").bind(id),
    auditStmt(c, "tax_invoice.draft_deleted", "tax_invoice", id),
  ]);
  return c.json({ ok: true });
});

// ───────────── Issue (finalise) ─────────────
tax.post("/:id/issue", async (c) => {
  const id = Number(c.req.param("id")), me = c.get("user");
  await parseBody(c, z.object({ confirm: z.literal(true, { error: "Confirm that you want to issue this invoice" }) }));
  const db = c.env.DB;
  const inv = await db.prepare("SELECT * FROM tax_invoices WHERE id = ?").bind(id).first<any>();
  if (!inv) return fail(404, "Invoice not found");
  if (inv.status !== "draft") return fail(409, inv.status === "issued" ? `This invoice was already issued as ${inv.invoice_number}.` : "A cancelled invoice can't be issued");
  const [itemsRes, client, biz, { today }] = await Promise.all([
    db.prepare("SELECT * FROM tax_invoice_items WHERE invoice_id = ? ORDER BY position, id").bind(id).all<any>(),
    db.prepare("SELECT * FROM clients WHERE id = ?").bind(inv.client_id).first<any>(), loadBusiness(db), clock(c),
  ]);
  const supplier = supplierOf(biz);
  const problems: string[] = [];
  if (!supplier.gstin || !GSTIN_RE.test(supplier.gstin)) problems.push("Add your valid GSTIN in Settings → Business.");
  if (!supplier.address) problems.push("Add your business address in Settings → Business.");
  if (!supplier.state_code) problems.push("Choose your business state in Settings → Business.");
  if (!client || client.status === "archived") problems.push("The client is missing or archived.");
  if (!itemsRes.results.length) problems.push("The invoice has no line items.");
  itemsRes.results.forEach((it: any, i: number) => { if (!it.sac_code) problems.push(`Line ${i + 1} (“${String(it.description).slice(0, 30)}”) needs a SAC code.`); });
  if (inv.invoice_date > today) problems.push("The invoice date is in the future.");
  if (problems.length) return fail(400, problems.join(" "));
  const fy = fiscalYear(inv.invoice_date);
  const last = await db.prepare("SELECT MAX(invoice_date) AS d FROM tax_invoices WHERE status <> 'draft' AND invoice_date >= ? AND invoice_date < ?").bind(fyStart(inv.invoice_date), `${Number(fyStart(inv.invoice_date).slice(0, 4)) + 1}-04-01`).first<{ d: string | null }>();
  if (last?.d && inv.invoice_date < last.d) return fail(400, `Invoice numbers must run in date order. An invoice dated ${last.d} was already issued in ${fy}, so this one can't be dated earlier.`);
  // Recompute from the stored lines; refuse if the stored totals are stale.
  const place = resolveSupply(supplier, client, inv.place_of_supply_code);
  const { totals } = computeLines(itemsRes.results as unknown as Item[], place.supply, (biz.round_off_invoice ?? "1") === "1");
  if (place.supply !== inv.supply_type || totals.grand_total !== inv.grand_total || totals.tax_total !== inv.tax_total || totals.taxable_total !== inv.taxable_total) {
    return fail(409, "Your business or client details changed since this draft was saved, so its tax totals are out of date. Open the draft and save it again, then issue.");
  }
  if (totals.grand_total <= 0) return fail(400, "An invoice must have a total above zero.");
  if (inv.proforma_invoice_id) {
    const adv = await db.prepare("SELECT COALESCE(SUM(amount),0) AS a FROM payments WHERE proforma_invoice_id = ? AND tax_invoice_id IS NULL AND status='recorded'").bind(inv.proforma_invoice_id).first<{ a: number }>();
    if ((adv?.a ?? 0) > inv.grand_total) return fail(400, "Advance payments on the proforma exceed this invoice's total. Void or adjust them first.");
  }
  const snapSupplier = JSON.stringify(supplier), snapCustomer = JSON.stringify(customerSnapshot(client, place));
  const now = new Date().toISOString();
  const number = await allocateNumber(db, {
    docType: "tax_invoice", date: inv.invoice_date, prefix: biz.tax_invoice_prefix || "INV", guardSql: "EXISTS (SELECT 1 FROM tax_invoices WHERE id = ? AND status = 'draft')", guardArgs: [id],
    build: (num, n) => {
      const seqOk = "(SELECT last_number FROM invoice_sequences WHERE doc_type='tax_invoice' AND fiscal_year=?) = ?";
      const stmts = [
        db.prepare(`UPDATE tax_invoices SET invoice_number=?, status='issued', finalized_at=?, supplier_snapshot=?, customer_snapshot=?, updated_at=? WHERE id=? AND status='draft' AND ${seqOk}`)
          .bind(num, now, snapSupplier, snapCustomer, now, id, fy, n),
      ];
      if (inv.proforma_invoice_id) stmts.push(
        db.prepare(`UPDATE payments SET tax_invoice_id=?1 WHERE proforma_invoice_id=?2 AND tax_invoice_id IS NULL AND status='recorded' AND EXISTS (SELECT 1 FROM tax_invoices WHERE id=?1 AND status='issued' AND invoice_number=?3)`).bind(id, inv.proforma_invoice_id, num),
      );
      stmts.push(
        ...recomputePaid(db, id, num),
        db.prepare(`INSERT INTO activities (entity_type, entity_id, type, title, description, user_id) SELECT 'client', client_id, 'invoice_issued', 'Tax invoice issued', invoice_number, ? FROM tax_invoices WHERE id=? AND invoice_number=?`).bind(me.id, id, num),
        auditIf(c, "tax_invoice.issued", "tax_invoice", id, { number: num, total: inv.grand_total, client_id: inv.client_id }, "EXISTS (SELECT 1 FROM tax_invoices WHERE id=? AND invoice_number=?)", [id, num]),
      );
      if (inv.project_id) stmts.push(db.prepare(`INSERT INTO activities (entity_type, entity_id, type, title, description, user_id) SELECT 'project', project_id, 'invoice_issued', 'Tax invoice issued', invoice_number, ? FROM tax_invoices WHERE id=? AND invoice_number=?`).bind(me.id, id, num));
      return stmts;
    },
  });
  if (!number) return fail(409, "This invoice was just issued by someone else. Refresh to see it.");
  await syncProjectPayment(db, inv.project_id);
  // Freeze the legal copy in private storage. If this step fails the invoice is still valid; the PDF is regenerated on demand.
  try {
    const pdf = await taxInvoicePdf(c.env, id);
    if (pdf) { const key = `invoices/tax/${id}-${number.replace(/\//g, "-")}.pdf`; await files(c.env.DB).put(key, pdf.bytes, { httpMetadata: { contentType: "application/pdf" } }); await db.prepare("UPDATE tax_invoices SET pdf_key=? WHERE id=?").bind(key, id).run(); }
  } catch (e) { console.error("Could not store invoice PDF", e); }
  return c.json({ invoice_number: number });
});

// ───────────── Cancel (void) ─────────────
tax.post("/:id/cancel", async (c) => {
  const id = Number(c.req.param("id"));
  const b = await parseBody(c, z.object({ reason: z.string().trim().min(5, "Give a reason (at least 5 characters)").max(500) }));
  const db = c.env.DB;
  const inv = await db.prepare("SELECT * FROM tax_invoices WHERE id = ?").bind(id).first<any>();
  if (!inv) return fail(404, "Invoice not found");
  if (inv.status !== "issued") return fail(409, inv.status === "cancelled" ? "This invoice is already cancelled" : "Drafts are deleted, not cancelled");
  const now = new Date().toISOString();
  const [res] = await db.batch([
    db.prepare(`UPDATE tax_invoices SET status='cancelled', cancelled_at=?, cancel_reason=?, updated_at=? WHERE id=? AND status='issued' AND amount_paid=0
                  AND NOT EXISTS (SELECT 1 FROM payments WHERE tax_invoice_id=?4 AND status='recorded') AND NOT EXISTS (SELECT 1 FROM credit_debit_notes WHERE tax_invoice_id=?4)`)
      .bind(now, b.reason, now, id),
    db.prepare("UPDATE proforma_invoices SET status='accepted', converted_tax_invoice_id=NULL WHERE converted_tax_invoice_id=? AND EXISTS (SELECT 1 FROM tax_invoices WHERE id=? AND status='cancelled')").bind(id, id),
    db.prepare(`INSERT INTO activities (entity_type, entity_id, type, title, description, user_id) SELECT 'client', client_id, 'invoice_cancelled', 'Tax invoice cancelled', invoice_number || ' — ' || cancel_reason, ? FROM tax_invoices WHERE id=? AND status='cancelled'`).bind(c.get("user").id, id),
    auditIf(c, "tax_invoice.cancelled", "tax_invoice", id, { number: inv.invoice_number, reason: b.reason }, "EXISTS (SELECT 1 FROM tax_invoices WHERE id=? AND status='cancelled')", [id]),
  ]);
  if (!res.meta.changes) return fail(409, "This invoice has payments or credit/debit notes recorded, so it can't be cancelled. Void the payments first, or issue a credit note instead.");
  await syncProjectPayment(db, inv.project_id);
  return c.json({ ok: true });
});

// ───────────── Credit / debit notes ─────────────
const noteSchema = z.object({
  note_type: z.enum(["credit", "debit"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD date format"),
  reason: reqStr(500),
  items: z.array(itemSchema).min(1, "Add at least one line").max(50),
});

tax.post("/:id/notes", async (c) => {
  const id = Number(c.req.param("id")), me = c.get("user"), db = c.env.DB;
  const b = await parseBody(c, noteSchema);
  const inv = await db.prepare("SELECT * FROM tax_invoices WHERE id = ?").bind(id).first<any>();
  if (!inv) return fail(404, "Invoice not found");
  if (inv.status !== "issued") return fail(409, "Credit and debit notes can only be raised against issued invoices");
  const { today } = await clock(c);
  if (b.date < inv.invoice_date) return fail(400, "A note can't be dated before its invoice");
  if (b.date > today) return fail(400, "The note date can't be in the future");
  const { results, totals } = computeLines(b.items, inv.supply_type, false);
  if (totals.grand_total <= 0) return fail(400, "A note must have a total above zero.");
  const delta = b.note_type === "credit" ? -totals.grand_total : totals.grand_total;
  const deltaTaxable = b.note_type === "credit" ? -totals.taxable_total : totals.taxable_total;
  if (inv.taxable_total + inv.adjustment_taxable + deltaTaxable < 0) return fail(400, "This credit note is larger than the invoice's remaining value.");
  if (inv.grand_total + inv.adjustment_total + delta < inv.amount_paid) return fail(400, "Payments already received exceed the invoice's value after this credit note. Void or refund payments first, then raise the note.");
  const biz = await loadBusiness(db);
  const docType = b.note_type === "credit" ? "credit_note" : "debit_note";
  const prefix = (b.note_type === "credit" ? biz.credit_note_prefix : biz.debit_note_prefix) || (b.note_type === "credit" ? "CN" : "DN");
  const fy = fiscalYear(b.date);
  const guard = "EXISTS (SELECT 1 FROM tax_invoices WHERE id = ? AND status = 'issued' AND grand_total + adjustment_total + ? >= amount_paid)";
  const number = await allocateNumber(db, {
    docType, date: b.date, prefix, guardSql: guard, guardArgs: [id, delta],
    build: (num, n) => [
      db.prepare(`INSERT INTO credit_debit_notes (note_type, note_number, tax_invoice_id, client_id, note_date, reason, supply_type, taxable_total, cgst_total, sgst_total, igst_total, tax_total, grand_total, amount_in_words, created_by)
                  SELECT ?, ?, t.id, t.client_id, ?, ?, t.supply_type, ?, ?, ?, ?, ?, ?, ?, ? FROM tax_invoices t
                   WHERE t.id = ? AND t.status = 'issued' AND (SELECT last_number FROM invoice_sequences WHERE doc_type = ? AND fiscal_year = ?) = ?`)
        .bind(b.note_type, num, b.date, b.reason, totals.taxable_total, totals.cgst_total, totals.sgst_total, totals.igst_total, totals.tax_total, totals.grand_total, amountInWords(totals.grand_total), me.id, id, docType, fy, n),
      ...b.items.map((it, i) => db.prepare(`INSERT INTO credit_debit_note_items (note_id, description, sac_code, quantity, unit_price, discount, tax_rate, tax_treatment, taxable_value, cgst, sgst, igst, line_total, position)
                  SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM credit_debit_notes WHERE note_number = ?`)
        .bind(it.description, it.sac_code, it.quantity, it.unit_price, it.discount, it.tax_rate, it.tax_treatment, results[i].taxable_value, results[i].cgst, results[i].sgst, results[i].igst, results[i].line_total, i, num)),
      db.prepare("UPDATE tax_invoices SET adjustment_total = adjustment_total + ?1, adjustment_taxable = adjustment_taxable + ?2, updated_at = ?3 WHERE id = ?4 AND EXISTS (SELECT 1 FROM credit_debit_notes WHERE note_number = ?5)").bind(delta, deltaTaxable, new Date().toISOString(), id, num),
      db.prepare(`UPDATE tax_invoices SET payment_status = ${PAY_STATUS_SQL} WHERE id = ?1 AND EXISTS (SELECT 1 FROM credit_debit_notes WHERE note_number = ?2)`).bind(id, num),
      db.prepare(`INSERT INTO activities (entity_type, entity_id, type, title, description, user_id) SELECT 'client', client_id, 'note_issued', ?, note_number || ' — ' || reason, ? FROM credit_debit_notes WHERE note_number = ?`)
        .bind(`${b.note_type === "credit" ? "Credit" : "Debit"} note issued`, me.id, num),
      auditIf(c, `tax_invoice.${b.note_type}_note_issued`, "tax_invoice", id, { number: num, total: totals.grand_total, reason: b.reason }, "EXISTS (SELECT 1 FROM credit_debit_notes WHERE note_number = ?)", [num]),
    ],
  });
  if (!number) return fail(409, "The invoice changed while the note was being created. Refresh and try again.");
  await syncProjectPayment(db, inv.project_id);
  const row = await db.prepare("SELECT id FROM credit_debit_notes WHERE note_number = ?").bind(number).first<{ id: number }>();
  return c.json({ id: row!.id, note_number: number }, 201);
});

tax.get("/notes/:noteId/pdf", async (c) => {
  const r = await notePdf(c.env, Number(c.req.param("noteId")));
  if (!r) return fail(404, "Note not found");
  return pdfResponse(r.bytes, r.filename, c.req.query("download") === "1");
});

// ───────────── PDF + email ─────────────
async function invoicePdfBytes(c: Context<AppContext>, id: number) {
  const inv = await c.env.DB.prepare("SELECT status, pdf_key FROM tax_invoices WHERE id = ?").bind(id).first<any>();
  if (!inv) return null;
  if (inv.status === "issued" && inv.pdf_key) { // the frozen legal copy
    const obj = await files(c.env.DB).get(inv.pdf_key);
    if (obj) { const name = inv.pdf_key.split("/").pop()!.replace(/^\d+-/, ""); return { bytes: new Uint8Array(await obj.arrayBuffer()), filename: name }; }
  }
  return taxInvoicePdf(c.env, id);
}

tax.get("/:id/pdf", async (c) => {
  const r = await invoicePdfBytes(c, Number(c.req.param("id")));
  if (!r) return fail(404, "Invoice not found");
  return pdfResponse(r.bytes, r.filename, c.req.query("download") === "1");
});

tax.post("/:id/email", async (c) => {
  const id = Number(c.req.param("id"));
  if (!emailConfigured(c.env)) return fail(400, "Email sending isn't configured. Add RESEND_API_KEY and EMAIL_FROM (see the README).");
  const b = await parseBody(c, z.object({ to: z.string().email().max(200), message: optStr(2000) }));
  const inv = await c.env.DB.prepare("SELECT * FROM tax_invoices WHERE id = ?").bind(id).first<any>();
  if (!inv) return fail(404, "Invoice not found");
  if (inv.status !== "issued") return fail(409, "Only issued invoices can be emailed");
  const pdf = await invoicePdfBytes(c, id);
  const biz = await loadBusiness(c.env.DB);
  const ok = pdf && (await sendEmail(c.env, b.to, `Tax invoice ${inv.invoice_number} from ${biz.agency_name || "Webjal Studios"}`, [b.message ?? "Please find your tax invoice attached."], undefined, [{ filename: pdf.filename, bytes: pdf.bytes }]));
  if (!ok) return fail(400, "The email provider rejected the message. Check the sender domain and API key.");
  await c.env.DB.batch([
    activityStmt(c.env.DB, "client", inv.client_id, "invoice_emailed", `Invoice ${inv.invoice_number} emailed to ${b.to}`, null, c.get("user").id),
    auditStmt(c, "tax_invoice.emailed", "tax_invoice", id, { to: b.to }),
  ]);
  return c.json({ ok: true });
});

export default tax;
