import type { Context } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { GSTIN_RE, fail, optDate, optId, optStr, reqStr, getSetting, todayIn } from "./util";
import { STATES, calcLine, fiscalYear, formatDocNumber, stateCodeFor, stateNameFor, sumTotals, type LineResult, type Supply } from "./gst";

// ───────────── Business profile ─────────────
export async function loadBusiness(db: D1Database): Promise<Record<string, string>> {
  const { results } = await db.prepare("SELECT key, value FROM business_settings").all<{ key: string; value: string | null }>();
  return Object.fromEntries(results.map((r) => [r.key, r.value ?? ""]));
}
export interface Supplier {
  name: string; address: string; phone: string; email: string; website: string; gstin: string; state: string; state_code: string;
  bank_name: string; bank_account_name: string; bank_account_number: string; bank_ifsc: string; bank_branch: string; upi_id: string; logo_key: string;
}
export const supplierOf = (b: Record<string, string>): Supplier => ({
  name: b.agency_name || "Webjal Studios", address: b.business_address ?? "", phone: b.business_phone ?? "", email: b.business_email ?? "", website: b.business_website ?? "",
  gstin: b.business_gstin ?? "", state: b.business_state ?? "", state_code: b.business_state_code || stateCodeFor(b.business_state) || "",
  bank_name: b.bank_name ?? "", bank_account_name: b.bank_account_name ?? "", bank_account_number: b.bank_account_number ?? "", bank_ifsc: b.bank_ifsc ?? "", bank_branch: b.bank_branch ?? "",
  upi_id: b.upi_id ?? "", logo_key: b.logo_key ?? "",
});

// ───────────── Line items ─────────────
export const itemSchema = z.object({
  service_id: optId,
  description: reqStr(500),
  sac_code: z.string().nullish().transform((v) => v?.trim() || null).refine((v) => v === null || /^\d{4,8}$/.test(v), "SAC code must be 4 to 8 digits"),
  quantity: z.number().positive().max(100000),
  unit_price: z.number().int().min(0).max(10_000_000_000), // paise, up to ₹10 crore per unit
  discount: z.number().int().min(0).max(100_000_000_000).default(0),
  tax_rate: z.number().min(0).max(100),
  tax_treatment: z.enum(["taxable", "exempt", "zero_rated"]).default("taxable"),
});
export type Item = z.output<typeof itemSchema>;

export const docSchema = z.object({
  client_id: z.number().int().positive(),
  project_id: optId,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD date format"),
  due_date: optDate, // valid-until for proformas
  place_of_supply_code: z.string().regex(/^\d{2}$/).nullish().transform((v) => v ?? null),
  payment_terms: optStr(1000),
  notes: optStr(2000),
  terms: optStr(3000),
  reverse_charge: z.boolean().default(false),
  items: z.array(itemSchema).min(1, "Add at least one line item").max(100),
});

export function computeLines(items: Item[], supply: Supply, roundOff: boolean) {
  let results: LineResult[];
  try { results = items.map((i) => calcLine(i, supply)); }
  catch (e) { return fail(400, (e as Error).message); }
  return { results, totals: sumTotals(results, roundOff) };
}

// ───────────── Place of supply ─────────────
export function resolveSupply(supplier: Supplier, client: any, overrideCode: string | null) {
  const sup = supplier.state_code;
  if (!sup) fail(400, "Set your business state in Settings → Business before creating invoices.");
  const code = overrideCode ?? client.state_code ?? stateCodeFor(client.state);
  if (!code) fail(400, "This client has no state or GSTIN on file. Add it on the client profile, or choose the place of supply on the invoice.");
  const name = stateNameFor(code);
  if (!name) fail(400, `Unknown state code ${code}`);
  return { code: code!, name: name!, supply: (code === sup ? "intra" : "inter") as Supply };
}

export const customerSnapshot = (c: any, place: { code: string; name: string }) => ({
  name: c.name, business_name: c.business_name, contact_person: c.contact_person, address: c.billing_address, city: c.city, state: c.state ?? place.name,
  pin_code: c.pin_code, gstin: c.gstin, state_code: place.code, email: c.email, phone: c.phone,
});

export const PAY_STATUS_SQL = `CASE WHEN amount_paid <= 0 THEN 'unpaid' WHEN amount_paid >= grand_total + adjustment_total THEN 'paid' ELSE 'partial' END`;

export async function clock(c: Context<AppContext>) {
  const tz = await getSetting(c.env.DB, "timezone", "Asia/Kolkata");
  return { tz, today: todayIn(tz) };
}

// ───────────── Gap-free numbering ─────────────
/**
 * Allocates the next number in a series and runs `build(number)` statements in ONE atomic D1 batch.
 * The series counter only advances if `guardSql` holds (e.g. "the invoice is still a draft"), so a lost race
 * never burns a number. Uniqueness is also enforced by UNIQUE(invoice_number); on a collision we retry.
 */
export async function allocateNumber(
  db: D1Database,
  o: { docType: "proforma" | "tax_invoice" | "credit_note" | "debit_note"; date: string; prefix: string; guardSql: string; guardArgs: unknown[]; build: (number: string, n: number) => D1PreparedStatement[] },
): Promise<string | null> {
  const fy = fiscalYear(o.date);
  await db.prepare("INSERT OR IGNORE INTO invoice_sequences (doc_type, fiscal_year, last_number) VALUES (?,?,0)").bind(o.docType, fy).run();
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await db.prepare("SELECT last_number FROM invoice_sequences WHERE doc_type=? AND fiscal_year=?").bind(o.docType, fy).first<{ last_number: number }>();
    const last = row?.last_number ?? 0, n = last + 1;
    const number = formatDocNumber(o.prefix, fy, n);
    try {
      const res = await db.batch([
        db.prepare(`UPDATE invoice_sequences SET last_number=? WHERE doc_type=? AND fiscal_year=? AND last_number=? AND ${o.guardSql}`).bind(n, o.docType, fy, last, ...o.guardArgs),
        ...o.build(number, n),
      ]);
      if (res[0].meta.changes) return number;
      // Counter did not move: either the guard failed (someone else already acted) or another request took this number.
      const now = await db.prepare("SELECT last_number FROM invoice_sequences WHERE doc_type=? AND fiscal_year=?").bind(o.docType, fy).first<{ last_number: number }>();
      if (now && now.last_number === last) return null; // guard failed, nothing happened
    } catch (e) {
      if (!String(e).includes("UNIQUE")) throw e;
    }
  }
  throw new Error("Could not allocate a document number. Please try again.");
}

export const docFilename = (number: string) => `${number.replace(/[\\/]/g, "-")}.pdf`;
export { STATES };

/** Keeps a project's payment status in step with its issued invoices (only when it has any). */
export async function syncProjectPayment(db: D1Database, projectId: number | null | undefined) {
  if (!projectId) return;
  await db.prepare(
    `UPDATE projects SET payment_status = (
        SELECT CASE WHEN SUM(grand_total + adjustment_total) > 0 AND SUM(amount_paid) >= SUM(grand_total + adjustment_total) THEN 'paid' WHEN SUM(amount_paid) > 0 THEN 'partial' ELSE 'unpaid' END
          FROM tax_invoices WHERE project_id = ?1 AND status = 'issued'), updated_at = ?2
      WHERE id = ?1 AND EXISTS (SELECT 1 FROM tax_invoices WHERE project_id = ?1 AND status = 'issued')`,
  ).bind(projectId, new Date().toISOString()).run();
}

/** Audit row written inside the same atomic batch as the financial change, and only if `existsSql` holds. */
export function auditIf(c: Context<AppContext>, action: string, entityType: string, entityId: number, details: unknown, existsSql: string, existsArgs: unknown[]) {
  const u = c.get("user");
  return c.env.DB.prepare(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip) SELECT ?, ?, ?, ?, ?, ? WHERE ${existsSql}`)
    .bind(u.id, action, entityType, entityId, JSON.stringify(details), c.req.header("CF-Connecting-IP") ?? "unknown", ...existsArgs);
}

/**
 * Recomputes an invoice's amount_paid from recorded payments, then its payment_status. Two statements on purpose:
 * SQLite evaluates every SET expression against the OLD row, so status must be derived in a second UPDATE.
 * With `onlyIfNumber`, both only apply if the invoice is issued under that number (used inside the issue batch).
 */
export function recomputePaid(db: D1Database, invoiceId: number, onlyIfNumber?: string): D1PreparedStatement[] {
  const now = new Date().toISOString();
  const g1 = onlyIfNumber ? " AND status='issued' AND invoice_number=?3" : "";
  const g2 = onlyIfNumber ? " AND status='issued' AND invoice_number=?2" : "";
  return [
    db.prepare(`UPDATE tax_invoices SET amount_paid=(SELECT COALESCE(SUM(amount),0) FROM payments WHERE tax_invoice_id=?1 AND status='recorded'), updated_at=?2 WHERE id=?1${g1}`).bind(...(onlyIfNumber ? [invoiceId, now, onlyIfNumber] : [invoiceId, now])),
    db.prepare(`UPDATE tax_invoices SET payment_status=${PAY_STATUS_SQL} WHERE id=?1${g2}`).bind(...(onlyIfNumber ? [invoiceId, onlyIfNumber] : [invoiceId])),
  ];
}
