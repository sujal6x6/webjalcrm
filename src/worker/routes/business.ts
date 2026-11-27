import { files } from "../lib/files";
import { Hono } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { audit, fail, optEmail, optPhone, optStr, optUrl, parseBody, reqStr, GSTIN_RE } from "../lib/util";
import { STATES, stateCodeFor, stateNameFor } from "../lib/gst";
import { loadBusiness } from "../lib/invoicing";
import { requireAdmin } from "../middleware";

const business = new Hono<AppContext>();
business.use("*", requireAdmin);

const prefix = z.string().transform((s) => s.trim().toUpperCase()).refine((s) => /^[A-Z0-9]{1,5}$/.test(s), "Use 1–5 letters or digits");
const schema = z.object({
  agency_name: reqStr(120), business_address: optStr(500), business_phone: optPhone, business_email: optEmail, business_website: optUrl,
  business_gstin: z.string().max(20).nullish().transform((v) => v?.trim().toUpperCase() || null).refine((v) => v === null || GSTIN_RE.test(v), "Enter a valid 15-character GSTIN"),
  business_state: z.string().max(80).nullish().transform((v) => v?.trim() || null).refine((v) => v === null || !!stateCodeFor(v), "Choose a state from the list"),
  bank_name: optStr(100), bank_account_name: optStr(100), bank_account_number: optStr(40), bank_ifsc: optStr(20), bank_branch: optStr(100), upi_id: optStr(80),
  proforma_prefix: prefix, tax_invoice_prefix: prefix, credit_note_prefix: prefix, debit_note_prefix: prefix,
  round_off_invoice: z.boolean(), proforma_validity_days: z.number().int().min(1).max(365),
  default_payment_terms: optStr(1000), default_invoice_terms: optStr(3000),
});

const KEYS = ["agency_name", "business_address", "business_phone", "business_email", "business_website", "business_gstin", "business_state", "business_state_code", "bank_name",
  "bank_account_name", "bank_account_number", "bank_ifsc", "bank_branch", "upi_id", "proforma_prefix", "tax_invoice_prefix", "credit_note_prefix", "debit_note_prefix",
  "round_off_invoice", "proforma_validity_days", "default_payment_terms", "default_invoice_terms", "logo_key"];

async function read(c: import("hono").Context<AppContext>) {
  const b = await loadBusiness(c.env.DB);
  const used = await c.env.DB.prepare("SELECT (SELECT COUNT(*) FROM tax_invoices WHERE status <> 'draft') AS issued, (SELECT COUNT(*) FROM proforma_invoices) AS proformas").first<any>();
  return {
    agency_name: b.agency_name ?? "", business_address: b.business_address ?? "", business_phone: b.business_phone ?? "", business_email: b.business_email ?? "", business_website: b.business_website ?? "",
    business_gstin: b.business_gstin ?? "", business_state: b.business_state ?? "", business_state_code: b.business_state_code || stateCodeFor(b.business_state) || "",
    bank_name: b.bank_name ?? "", bank_account_name: b.bank_account_name ?? "", bank_account_number: b.bank_account_number ?? "", bank_ifsc: b.bank_ifsc ?? "", bank_branch: b.bank_branch ?? "", upi_id: b.upi_id ?? "",
    proforma_prefix: b.proforma_prefix || "PI", tax_invoice_prefix: b.tax_invoice_prefix || "INV", credit_note_prefix: b.credit_note_prefix || "CN", debit_note_prefix: b.debit_note_prefix || "DN",
    round_off_invoice: (b.round_off_invoice ?? "1") === "1", proforma_validity_days: Number(b.proforma_validity_days || 15),
    default_payment_terms: b.default_payment_terms ?? "", default_invoice_terms: b.default_invoice_terms ?? "",
    has_logo: !!b.logo_key, documents_issued: used?.issued ?? 0, proformas_created: used?.proformas ?? 0, states: STATES,
    ready_for_tax_invoices: !!(b.business_gstin && (b.business_state_code || stateCodeFor(b.business_state)) && b.business_address),
  };
}

business.get("/", async (c) => c.json(await read(c)));

business.put("/", async (c) => {
  const b = await parseBody(c, schema);
  let code = stateCodeFor(b.business_state);
  if (b.business_gstin) {
    const gCode = b.business_gstin.slice(0, 2);
    if (b.business_state && gCode !== code) return fail(400, `GSTIN starts with ${gCode} (${stateNameFor(gCode) ?? "unknown"}), which doesn't match the selected state ${b.business_state}.`);
    code = gCode; if (!b.business_state) b.business_state = stateNameFor(gCode);
  }
  const vals: Record<string, string> = { ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v == null ? "" : typeof v === "boolean" ? (v ? "1" : "0") : String(v)])), business_state_code: code ?? "" };
  const now = new Date().toISOString();
  await c.env.DB.batch(KEYS.filter((k) => k in vals).map((k) => c.env.DB.prepare(
    "INSERT INTO business_settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").bind(k, vals[k], now)));
  await audit(c, "settings.business_updated", "settings", null, { gstin: b.business_gstin, state: b.business_state, prefixes: [b.proforma_prefix, b.tax_invoice_prefix, b.credit_note_prefix, b.debit_note_prefix], round_off: b.round_off_invoice });
  return c.json(await read(c));
});

// Logo: private in D1, shown on PDFs and in Settings.
business.post("/logo", async (c) => {
  let form: FormData;
  try { form = await c.req.formData(); } catch { return fail(400, "Upload the logo as multipart form data"); }
  const file = form.get("file");
  if (!(file instanceof File)) return fail(400, "Choose an image file");
  if (file.size > 1024 * 1024) return fail(400, "Logo must be under 1 MB");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!isPng && !isJpg) return fail(400, "Logo must be a PNG or JPG image");
  const old = await c.env.DB.prepare("SELECT value FROM business_settings WHERE key='logo_key'").first<{ value: string }>();
  const key = `business/logo-${crypto.randomUUID()}.${isPng ? "png" : "jpg"}`;
  await files(c.env.DB).put(key, bytes, { httpMetadata: { contentType: isPng ? "image/png" : "image/jpeg" } });
  await c.env.DB.prepare("INSERT INTO business_settings (key, value, updated_at) VALUES ('logo_key', ?1, ?2) ON CONFLICT(key) DO UPDATE SET value=?1, updated_at=?2").bind(key, new Date().toISOString()).run();
  if (old?.value) await files(c.env.DB).delete(old.value);
  await audit(c, "settings.logo_updated", "settings", null);
  return c.json({ ok: true });
});

business.get("/logo", async (c) => {
  const key = (await c.env.DB.prepare("SELECT value FROM business_settings WHERE key='logo_key'").first<{ value: string }>())?.value;
  const obj = key ? await files(c.env.DB).get(key) : null;
  if (!obj) return fail(404, "No logo uploaded");
  return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType ?? "image/png", "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
});

business.delete("/logo", async (c) => {
  const key = (await c.env.DB.prepare("SELECT value FROM business_settings WHERE key='logo_key'").first<{ value: string }>())?.value;
  if (key) await files(c.env.DB).delete(key);
  await c.env.DB.prepare("UPDATE business_settings SET value='' WHERE key='logo_key'").run();
  await audit(c, "settings.logo_removed", "settings", null);
  return c.json({ ok: true });
});

export default business;
