// GST calculation engine. Pure functions, integer paise, BigInt for intermediate products so
// large invoices can never lose precision. Rounding is half-up to the nearest paisa.

export type Supply = "intra" | "inter";
export type TaxTreatment = "taxable" | "exempt" | "zero_rated";

export const STATES: { code: string; name: string }[] = [
  ["01", "Jammu and Kashmir"], ["02", "Himachal Pradesh"], ["03", "Punjab"], ["04", "Chandigarh"], ["05", "Uttarakhand"], ["06", "Haryana"],
  ["07", "Delhi"], ["08", "Rajasthan"], ["09", "Uttar Pradesh"], ["10", "Bihar"], ["11", "Sikkim"], ["12", "Arunachal Pradesh"], ["13", "Nagaland"],
  ["14", "Manipur"], ["15", "Mizoram"], ["16", "Tripura"], ["17", "Meghalaya"], ["18", "Assam"], ["19", "West Bengal"], ["20", "Jharkhand"],
  ["21", "Odisha"], ["22", "Chhattisgarh"], ["23", "Madhya Pradesh"], ["24", "Gujarat"], ["26", "Dadra and Nagar Haveli and Daman and Diu"],
  ["27", "Maharashtra"], ["29", "Karnataka"], ["30", "Goa"], ["31", "Lakshadweep"], ["32", "Kerala"], ["33", "Tamil Nadu"], ["34", "Puducherry"],
  ["35", "Andaman and Nicobar Islands"], ["36", "Telangana"], ["37", "Andhra Pradesh"], ["38", "Ladakh"], ["97", "Other Territory"], ["96", "Other Country (export)"],
].map(([code, name]) => ({ code, name }));
export const stateCodeFor = (name: string | null | undefined): string | null =>
  name ? STATES.find((s) => s.name.toLowerCase() === name.trim().toLowerCase())?.code ?? null : null;
export const stateNameFor = (code: string | null | undefined): string | null => STATES.find((s) => s.code === code)?.name ?? null;

// ───────────── Integer maths ─────────────
const divRound = (num: bigint, den: bigint): bigint => (num * 2n + den) / (den * 2n); // half-up, non-negative operands

export interface LineInput { quantity: number; unit_price: number; discount: number; tax_rate: number; tax_treatment: TaxTreatment }
export interface LineResult {
  gross: number; discount: number; taxable_value: number; cgst: number; sgst: number; igst: number; tax: number; line_total: number; effective_rate: number;
}

export function qtyToMilli(q: number): number {
  const milli = Math.round(q * 1000);
  if (!Number.isFinite(q) || q <= 0 || Math.abs(milli - q * 1000) > 1e-6) throw new Error("Quantity can have at most 3 decimal places and must be above zero");
  return milli;
}

export function calcLine(l: LineInput, supply: Supply): LineResult {
  const gross = Number(divRound(BigInt(qtyToMilli(l.quantity)) * BigInt(l.unit_price), 1000n));
  if (l.discount > gross) throw new Error("Discount cannot be more than the line amount");
  const taxable = gross - l.discount;
  const rate = l.tax_treatment === "taxable" ? l.tax_rate : 0; // exempt and zero-rated supplies carry no GST
  const rateBp = BigInt(Math.round(rate * 100)); // basis points: 18% = 1800
  let cgst = 0, sgst = 0, igst = 0;
  if (rateBp > 0n) {
    if (supply === "intra") { cgst = sgst = Number(divRound(BigInt(taxable) * rateBp, 20000n)); } // each half = rate/2
    else igst = Number(divRound(BigInt(taxable) * rateBp, 10000n));
  }
  const tax = cgst + sgst + igst;
  return { gross, discount: l.discount, taxable_value: taxable, cgst, sgst, igst, tax, line_total: taxable + tax, effective_rate: rate };
}

export interface Totals {
  subtotal: number; discount_total: number; taxable_total: number; cgst_total: number; sgst_total: number; igst_total: number;
  tax_total: number; round_off: number; grand_total: number;
}
export function sumTotals(lines: LineResult[], roundOff: boolean): Totals {
  const t = lines.reduce((a, l) => ({
    subtotal: a.subtotal + l.gross, discount_total: a.discount_total + l.discount, taxable_total: a.taxable_total + l.taxable_value,
    cgst_total: a.cgst_total + l.cgst, sgst_total: a.sgst_total + l.sgst, igst_total: a.igst_total + l.igst,
  }), { subtotal: 0, discount_total: 0, taxable_total: 0, cgst_total: 0, sgst_total: 0, igst_total: 0 });
  const tax_total = t.cgst_total + t.sgst_total + t.igst_total;
  const exact = t.taxable_total + tax_total;
  const grand_total = roundOff ? Math.floor((exact + 50) / 100) * 100 : exact; // nearest rupee, half-up
  return { ...t, tax_total, round_off: grand_total - exact, grand_total };
}

// ───────────── Dates, numbering ─────────────
/** Indian financial year label for a date, e.g. 2026-11-21 → "26-27", 2027-02-01 → "26-27". */
export function fiscalYear(date: string): string {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
export const fyStart = (date: string): string => `${Number(date.slice(5, 7)) >= 4 ? date.slice(0, 4) : Number(date.slice(0, 4)) - 1}-04-01`;
export const formatDocNumber = (prefix: string, fy: string, n: number): string => `${prefix}/${fy}/${String(n).padStart(4, "0")}`;

// ───────────── Amount in words (Indian numbering) ─────────────
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const below100 = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? " " + ONES[n % 10] : ""}`);
const below1000 = (n: number) => (n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? " " + below100(n % 100) : ""}` : below100(n));
function wholeInWords(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7), lakh = Math.floor((n % 1e7) / 1e5), thou = Math.floor((n % 1e5) / 1e3), rest = n % 1e3;
  if (crore) parts.push(`${wholeInWords(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thou) parts.push(`${below100(thou)} Thousand`);
  if (rest) parts.push(below1000(rest));
  return parts.join(" ");
}
export function amountInWords(paise: number): string {
  const neg = paise < 0; const p = Math.abs(paise);
  const rupees = Math.floor(p / 100), ps = p % 100;
  let s = `Rupees ${wholeInWords(rupees)}`;
  if (ps) s += ` and ${below100(ps)} Paise`;
  return `${neg ? "Minus " : ""}${s} Only`;
}
