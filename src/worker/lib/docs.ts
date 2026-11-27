import { files } from "./files";
import type { Env } from "../types";
import { calcLine, amountInWords, type Supply } from "./gst";
import { loadBusiness, supplierOf, docFilename, type Supplier } from "./invoicing";
import { renderPdf, type PdfDoc, type PdfItem } from "./pdf";

async function loadLogo(env: Env, key: string | undefined) {
  if (!key) return null;
  const obj = await files(env.DB).get(key);
  if (!obj) return null;
  return { bytes: new Uint8Array(await obj.arrayBuffer()), type: (key.endsWith(".png") ? "png" : "jpg") as "png" | "jpg" };
}
const parse = <T>(s: string | null | undefined): T | null => { try { return s ? (JSON.parse(s) as T) : null; } catch { return null; } };

const liveCustomer = (c: any) => ({ name: c.name, business_name: c.business_name, contact_person: c.contact_person, address: c.billing_address, city: c.city, state: c.state, pin_code: c.pin_code, gstin: c.gstin, state_code: c.state_code, email: c.email, phone: c.phone });

export async function taxInvoicePdf(env: Env, id: number): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const inv = await env.DB.prepare("SELECT * FROM tax_invoices WHERE id = ?").bind(id).first<any>();
  if (!inv) return null;
  const [items, client, biz] = await Promise.all([
    env.DB.prepare("SELECT * FROM tax_invoice_items WHERE invoice_id = ? ORDER BY position, id").bind(id).all<any>(),
    env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(inv.client_id).first<any>(),
    loadBusiness(env.DB),
  ]);
  const supplier = parse<Supplier>(inv.supplier_snapshot) ?? supplierOf(biz);
  const customer = parse<any>(inv.customer_snapshot) ?? liveCustomer(client);
  const bytes = await renderPdf({
    kind: "TAX INVOICE", number: inv.status === "draft" ? "DRAFT (number assigned on issue)" : inv.invoice_number, date: inv.invoice_date, dueLabel: "Due date", dueDate: inv.due_date,
    supplier, customer, placeOfSupply: inv.place_of_supply ? `${inv.place_of_supply}${inv.place_of_supply_code ? ` (${inv.place_of_supply_code})` : ""}` : null, supply: inv.supply_type as Supply,
    items: items.results as PdfItem[], totals: inv, words: amountInWords(inv.grand_total), paymentTerms: inv.payment_terms, notes: inv.notes, terms: inv.terms, reverseCharge: !!inv.reverse_charge,
    watermark: inv.status === "draft" ? "DRAFT" : inv.status === "cancelled" ? "CANCELLED" : null, logo: await loadLogo(env, supplier.logo_key),
    showBank: true,
  });
  return { bytes, filename: docFilename(inv.invoice_number.startsWith("DRAFT") ? `draft-${id}` : inv.invoice_number) };
}

export async function proformaPdf(env: Env, id: number): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const inv = await env.DB.prepare("SELECT * FROM proforma_invoices WHERE id = ?").bind(id).first<any>();
  if (!inv) return null;
  const [rows, client, biz] = await Promise.all([
    env.DB.prepare("SELECT * FROM proforma_invoice_items WHERE invoice_id = ? ORDER BY position, id").bind(id).all<any>(),
    env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(inv.client_id).first<any>(),
    loadBusiness(env.DB),
  ]);
  const supplier = supplierOf(biz);
  const supply = inv.supply_type as Supply;
  const items: PdfItem[] = rows.results.map((r: any) => { const l = calcLine(r, supply); return { ...r, cgst: l.cgst, sgst: l.sgst, igst: l.igst }; });
  const customer = parse<any>(inv.customer_snapshot) ?? liveCustomer(client);
  const bytes = await renderPdf({
    kind: "PROFORMA INVOICE", number: inv.invoice_number, date: inv.issue_date, dueLabel: "Valid until", dueDate: inv.valid_until, supplier, customer,
    placeOfSupply: inv.place_of_supply, supply, items, totals: inv, words: amountInWords(inv.grand_total), paymentTerms: inv.payment_terms, notes: inv.notes, terms: inv.terms,
    watermark: inv.status === "cancelled" ? "CANCELLED" : null, logo: await loadLogo(env, supplier.logo_key), showBank: true,
  });
  return { bytes, filename: docFilename(inv.invoice_number) };
}

export async function notePdf(env: Env, id: number): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const n = await env.DB.prepare("SELECT n.*, i.invoice_number AS inv_number, i.invoice_date AS inv_date, i.supplier_snapshot, i.customer_snapshot, i.place_of_supply FROM credit_debit_notes n JOIN tax_invoices i ON i.id = n.tax_invoice_id WHERE n.id = ?").bind(id).first<any>();
  if (!n) return null;
  const items = await env.DB.prepare("SELECT * FROM credit_debit_note_items WHERE note_id = ? ORDER BY position, id").bind(id).all<any>();
  const supplier = parse<Supplier>(n.supplier_snapshot) ?? supplierOf(await loadBusiness(env.DB));
  const bytes = await renderPdf({
    kind: n.note_type === "credit" ? "CREDIT NOTE" : "DEBIT NOTE", number: n.note_number, date: n.note_date, supplier, customer: parse<any>(n.customer_snapshot) ?? { name: "" },
    placeOfSupply: n.place_of_supply, supply: n.supply_type as Supply, items: items.results as PdfItem[], totals: { ...n, subtotal: n.taxable_total, discount_total: 0, round_off: 0 },
    words: amountInWords(n.grand_total), reference: { number: n.inv_number, date: n.inv_date }, reason: n.reason, logo: await loadLogo(env, supplier.logo_key), showBank: false,
  });
  return { bytes, filename: docFilename(n.note_number) };
}

export const pdfResponse = (bytes: Uint8Array, filename: string, download: boolean) =>
  new Response(bytes as unknown as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
