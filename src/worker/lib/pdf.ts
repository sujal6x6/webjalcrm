import { PDFDocument, PDFFont, PDFPage, degrees, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import latin400 from "../fonts/noto-latin-400.woff";
import latin700 from "../fonts/noto-latin-700.woff";
import ext400 from "../fonts/noto-latin-ext-400.woff";
import ext700 from "../fonts/noto-latin-ext-700.woff";
import type { Supplier } from "./invoicing";
import type { Supply } from "./gst";

export interface PdfItem {
  description: string; sac_code: string | null; quantity: number; unit_price: number; discount: number; tax_rate: number;
  tax_treatment: string; taxable_value: number; cgst: number; sgst: number; igst: number; line_total: number;
}
export interface PdfTotals { subtotal: number; discount_total: number; taxable_total: number; cgst_total: number; sgst_total: number; igst_total: number; tax_total: number; round_off: number; grand_total: number }
export interface PdfDoc {
  kind: "PROFORMA INVOICE" | "TAX INVOICE" | "CREDIT NOTE" | "DEBIT NOTE";
  number: string; date: string; dueLabel?: string; dueDate?: string | null;
  supplier: Supplier;
  customer: { name: string; business_name?: string | null; contact_person?: string | null; address?: string | null; city?: string | null; state?: string | null; pin_code?: string | null; gstin?: string | null; state_code?: string | null; email?: string | null; phone?: string | null };
  placeOfSupply: string | null; supply: Supply; items: PdfItem[]; totals: PdfTotals; words: string;
  paymentTerms?: string | null; notes?: string | null; terms?: string | null; reverseCharge?: boolean;
  reference?: { number: string; date: string } | null; reason?: string | null;
  watermark?: string | null; logo?: { bytes: Uint8Array; type: "png" | "jpg" } | null;
  amountPaid?: number; balance?: number; showBank: boolean;
}

const PURPLE = rgb(0.447, 0.161, 0.878), INK = rgb(0.11, 0.094, 0.188), MUTE = rgb(0.38, 0.35, 0.46), LINE = rgb(0.86, 0.84, 0.92), SHADE = rgb(0.965, 0.955, 0.99);
const W = 595.28, H = 841.89, M = 32, CW = W - 2 * M;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const date = (d: string | null | undefined) => (d ? `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : "");
const nf = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (paise: number) => `${paise < 0 ? "-" : ""}₹${nf.format(Math.abs(paise) / 100)}`;
const plain = (paise: number) => `${paise < 0 ? "-" : ""}${nf.format(Math.abs(paise) / 100)}`;
const qtyStr = (q: number) => String(Number(q.toFixed(3)));

export async function renderPdf(d: PdfDoc): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`${d.kind} ${d.number}`); pdf.setAuthor(d.supplier.name); pdf.setProducer("Webjal CRM");
  const f = { r: await pdf.embedFont(latin400, { subset: true }), b: await pdf.embedFont(latin700, { subset: true }), rx: await pdf.embedFont(ext400, { subset: true }), bx: await pdf.embedFont(ext700, { subset: true }) };
  const logo = d.logo ? (d.logo.type === "png" ? await pdf.embedPng(d.logo.bytes) : await pdf.embedJpg(d.logo.bytes)) : null;

  // Text helpers: the ₹ glyph lives in a separate font, so draw runs split around it.
  const runs = (t: string, bold: boolean): [string, PDFFont][] => t.split(/(₹)/).filter(Boolean).map((s) => [s, s === "₹" ? (bold ? f.bx : f.rx) : bold ? f.b : f.r]);
  const width = (t: string, size: number, bold = false) => runs(t, bold).reduce((a, [s, fo]) => a + fo.widthOfTextAtSize(s, size), 0);
  const fit = (t: string, size: number, max: number, bold = false) => { let s = size; while (s > 5.5 && width(t, s, bold) > max) s -= 0.25; return s; };
  const text = (page: PDFPage, t: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; align?: "l" | "r" | "c"; max?: number } = {}) => {
    let size = o.size ?? 9; if (o.max) size = fit(t, size, o.max, o.bold);
    const w = width(t, size, o.bold);
    let cx = o.align === "r" ? x - w : o.align === "c" ? x - w / 2 : x;
    for (const [s, fo] of runs(t, !!o.bold)) { page.drawText(s, { x: cx, y, size, font: fo, color: o.color ?? INK }); cx += fo.widthOfTextAtSize(s, size); }
  };
  const wrap = (t: string, max: number, size: number, bold = false): string[] => {
    const out: string[] = [];
    for (const para of t.split(/\r?\n/)) {
      let line = "";
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const cand = line ? `${line} ${word}` : word;
        if (width(cand, size, bold) <= max) line = cand;
        else { if (line) out.push(line); line = word; while (width(line, size, bold) > max && line.length > 1) { let k = line.length - 1; while (k > 1 && width(line.slice(0, k), size, bold) > max) k--; out.push(line.slice(0, k)); line = line.slice(k); } }
      }
      out.push(line);
    }
    return out;
  };

  const pages: PDFPage[] = [];
  const newPage = () => { const p = pdf.addPage([W, H]); pages.push(p); return p; };
  let page = newPage();
  let y = H - M;

  // ───── Header ─────
  const s = d.supplier;
  let lx = M;
  if (logo) { const sc = Math.min(54 / logo.height, 120 / logo.width); page.drawImage(logo, { x: M, y: y - logo.height * sc, width: logo.width * sc, height: logo.height * sc }); lx = M + logo.width * sc + 10; }
  text(page, s.name, lx, y - 12, { size: 15, bold: true });
  let ly = y - 26;
  for (const line of [...wrap(s.address, 250, 8.5), s.phone && `Phone: ${s.phone}`, s.email && `Email: ${s.email}`, s.website, s.gstin && `GSTIN: ${s.gstin}`, s.state && `State: ${s.state}${s.state_code ? ` (${s.state_code})` : ""}`].filter(Boolean) as string[]) {
    text(page, line, lx, ly, { size: 8.5, color: line.startsWith("GSTIN") ? INK : MUTE, bold: line.startsWith("GSTIN") }); ly -= 11;
  }
  const rx = W - M;
  text(page, d.kind, rx, y - 14, { size: 19, bold: true, color: PURPLE, align: "r" });
  let my = y - 34;
  const meta: [string, string][] = [[d.kind.includes("INVOICE") ? "Invoice No" : "Note No", d.number], ["Date", date(d.date)]];
  if (d.dueDate) meta.push([d.dueLabel ?? "Due date", date(d.dueDate)]);
  if (d.reference) { meta.push(["Original invoice", d.reference.number], ["Invoice date", date(d.reference.date)]); }
  if (d.placeOfSupply) meta.push(["Place of supply", d.placeOfSupply]);
  if (d.kind !== "PROFORMA INVOICE") meta.push(["Reverse charge", d.reverseCharge ? "Yes" : "No"]);
  for (const [k, v] of meta) { text(page, k, rx - 150, my, { size: 8.5, color: MUTE, align: "r" }); text(page, v, rx, my, { size: 8.5, bold: true, align: "r", max: 140 }); my -= 11.5; }
  y = Math.min(ly, my) - 8;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINE });
  y -= 6;

  if (d.kind === "PROFORMA INVOICE") {
    const msg = "This is a proforma invoice. It is not a tax invoice and does not evidence a completed taxable supply. No input tax credit can be claimed on it.";
    const lines = wrap(msg, CW - 16, 8, false);
    page.drawRectangle({ x: M, y: y - lines.length * 10 - 6, width: CW, height: lines.length * 10 + 6, color: rgb(1, 0.97, 0.88), borderColor: rgb(0.95, 0.8, 0.4), borderWidth: 0.6 });
    lines.forEach((l, i) => text(page, l, M + 8, y - 11 - i * 10, { size: 8, color: rgb(0.45, 0.3, 0) }));
    y -= lines.length * 10 + 14;
  }

  // ───── Bill to ─────
  const c = d.customer;
  text(page, "BILL TO", M, y - 10, { size: 8, bold: true, color: PURPLE });
  let cy = y - 23;
  text(page, c.business_name || c.name, M, cy, { size: 10.5, bold: true }); cy -= 12;
  if (c.business_name && c.name && c.business_name !== c.name) { text(page, `Attn: ${c.contact_person || c.name}`, M, cy, { size: 8.5, color: MUTE }); cy -= 11; }
  const addr = [c.address, [c.city, c.state, c.pin_code].filter(Boolean).join(", ")].filter(Boolean).join(", ");
  for (const l of wrap(addr, 270, 8.5)) { text(page, l, M, cy, { size: 8.5, color: MUTE }); cy -= 11; }
  text(page, c.gstin ? `GSTIN: ${c.gstin}` : "GSTIN: Unregistered", M, cy, { size: 8.5, bold: !!c.gstin }); cy -= 11;
  if (c.state_code) { text(page, `State: ${c.state ?? ""} (${c.state_code})`, M, cy, { size: 8.5, color: MUTE }); cy -= 11; }
  if (d.reason) { text(page, "REASON", W / 2 + 20, y - 10, { size: 8, bold: true, color: PURPLE }); let ry = y - 23; for (const l of wrap(d.reason, CW / 2 - 20, 8.5)) { text(page, l, W / 2 + 20, ry, { size: 8.5 }); ry -= 11; } cy = Math.min(cy, ry); }
  y = cy - 8;

  // ───── Items table ─────
  const cols = [
    { k: "#", w: 20, a: "c" }, { k: "Description", w: 150, a: "l" }, { k: "SAC", w: 40, a: "c" }, { k: "Qty", w: 30, a: "r" }, { k: "Rate", w: 54, a: "r" },
    { k: "Disc.", w: 44, a: "r" }, { k: "Taxable", w: 58, a: "r" }, { k: "GST %", w: 30, a: "r" }, { k: "GST", w: 48, a: "r" }, { k: "Amount", w: 55, a: "r" },
  ] as const;
  const colX: number[] = []; cols.reduce((x, c2) => { colX.push(x); return x + c2.w; }, M);
  const drawHead = () => {
    page.drawRectangle({ x: M, y: y - 16, width: CW, height: 16, color: PURPLE });
    cols.forEach((c2, i) => { const x = c2.a === "r" ? colX[i] + c2.w - 3 : c2.a === "c" ? colX[i] + c2.w / 2 : colX[i] + 4; text(page, c2.k, x, y - 11, { size: 8, bold: true, color: rgb(1, 1, 1), align: c2.a === "r" ? "r" : c2.a === "c" ? "c" : "l" }); });
    y -= 16;
  };
  drawHead();
  d.items.forEach((it, idx) => {
    const desc = wrap(it.description, cols[1].w - 8, 8.5);
    const rowH = Math.max(18, desc.length * 10.5 + 8);
    if (y - rowH < 190) { page = newPage(); y = H - M; text(page, `${d.kind} ${d.number} (continued)`, M, y - 8, { size: 9, bold: true, color: PURPLE }); y -= 18; drawHead(); }
    if (idx % 2 === 1) page.drawRectangle({ x: M, y: y - rowH, width: CW, height: rowH, color: SHADE });
    const ty = y - 12;
    const tax = it.cgst + it.sgst + it.igst;
    const rate = it.tax_treatment === "exempt" ? "Exempt" : it.tax_treatment === "zero_rated" ? "0 (Zero)" : `${it.tax_rate}`;
    const cells = [String(idx + 1), "", it.sac_code ?? "", qtyStr(it.quantity), plain(it.unit_price), it.discount ? plain(it.discount) : "-", plain(it.taxable_value), rate, plain(tax), plain(it.line_total)];
    cells.forEach((v, i) => { if (i === 1) return; const c2 = cols[i]; const x = c2.a === "r" ? colX[i] + c2.w - 3 : colX[i] + c2.w / 2; text(page, v, x, ty, { size: 8, align: c2.a === "r" ? "r" : "c", max: c2.w - 4 }); });
    desc.forEach((l, k) => text(page, l, colX[1] + 4, ty - k * 10.5, { size: 8.5 }));
    y -= rowH; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINE });
  });
  y -= 10;

  // ───── Totals + words ─────
  if (y < 260) { page = newPage(); y = H - M; }
  const t = d.totals, tx = W - M - 215, top = y;
  const rows: [string, string, boolean?][] = [["Subtotal", money(t.subtotal)]];
  if (t.discount_total) rows.push(["Discount", `-${money(t.discount_total)}`]);
  rows.push(["Taxable value", money(t.taxable_total)]);
  if (d.supply === "intra") { rows.push(["CGST", money(t.cgst_total)], ["SGST", money(t.sgst_total)]); } else rows.push(["IGST", money(t.igst_total)]);
  if (t.round_off) rows.push(["Round off", `${t.round_off < 0 ? "-" : ""}${money(Math.abs(t.round_off))}`]);
  rows.forEach(([k, v]) => { text(page, k, tx, y - 10, { size: 9, color: MUTE }); text(page, v, W - M, y - 10, { size: 9, align: "r" }); y -= 14; });
  page.drawRectangle({ x: tx - 6, y: y - 20, width: 221, height: 22, color: PURPLE });
  text(page, d.kind === "CREDIT NOTE" ? "Credit total" : "Grand total", tx, y - 14, { size: 10, bold: true, color: rgb(1, 1, 1) });
  text(page, money(t.grand_total), W - M - 4, y - 14, { size: 11, bold: true, color: rgb(1, 1, 1), align: "r", max: 120 });
  y -= 26;
  if (d.amountPaid !== undefined && d.kind === "TAX INVOICE") {
    text(page, "Amount received", tx, y - 10, { size: 9, color: MUTE }); text(page, money(d.amountPaid), W - M, y - 10, { size: 9, align: "r" }); y -= 14;
    text(page, "Balance due", tx, y - 10, { size: 9, bold: true }); text(page, money(d.balance ?? 0), W - M, y - 10, { size: 9, bold: true, align: "r" }); y -= 16;
  }
  let wy = top;
  text(page, "AMOUNT IN WORDS", M, wy - 10, { size: 8, bold: true, color: PURPLE }); wy -= 22;
  for (const l of wrap(d.words, tx - M - 20, 9, true)) { text(page, l, M, wy, { size: 9, bold: true }); wy -= 12; }
  for (const [label, body] of [["PAYMENT TERMS", d.paymentTerms], ["NOTES", d.notes]] as const) {
    if (!body) continue; wy -= 6; text(page, label, M, wy - 4, { size: 8, bold: true, color: PURPLE }); wy -= 16;
    for (const l of wrap(body, tx - M - 20, 8.5)) { text(page, l, M, wy, { size: 8.5, color: MUTE }); wy -= 10.5; }
  }
  y = Math.min(y, wy) - 8;

  // ───── Tax summary ─────
  const groups = new Map<string, { sac: string; rate: string; taxable: number; cgst: number; sgst: number; igst: number }>();
  for (const it of d.items) {
    const rate = it.tax_treatment === "taxable" ? `${it.tax_rate}%` : it.tax_treatment === "exempt" ? "Exempt" : "Zero-rated";
    const key = `${it.sac_code ?? ""}|${rate}`; const g = groups.get(key) ?? { sac: it.sac_code ?? "-", rate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    g.taxable += it.taxable_value; g.cgst += it.cgst; g.sgst += it.sgst; g.igst += it.igst; groups.set(key, g);
  }
  if (y < 150 + groups.size * 14) { page = newPage(); y = H - M; }
  text(page, "TAX SUMMARY", M, y - 8, { size: 8, bold: true, color: PURPLE }); y -= 14;
  const sc = [{ k: "SAC", w: 70 }, { k: "Rate", w: 70 }, { k: "Taxable value", w: 110 }, { k: d.supply === "intra" ? "CGST" : "IGST", w: 90 }, { k: d.supply === "intra" ? "SGST" : "", w: 90 }, { k: "Total tax", w: 101 }];
  let sx = M; page.drawRectangle({ x: M, y: y - 14, width: CW, height: 14, color: SHADE });
  sc.forEach((c2, i) => { text(page, c2.k, i < 2 ? sx + 4 : sx + c2.w - 4, y - 10, { size: 8, bold: true, align: i < 2 ? "l" : "r" }); sx += c2.w; }); y -= 14;
  for (const g of groups.values()) {
    const vals = [g.sac, g.rate, plain(g.taxable), plain(d.supply === "intra" ? g.cgst : g.igst), d.supply === "intra" ? plain(g.sgst) : "", plain(g.cgst + g.sgst + g.igst)];
    sx = M; vals.forEach((v, i) => { text(page, v, i < 2 ? sx + 4 : sx + sc[i].w - 4, y - 10, { size: 8, align: i < 2 ? "l" : "r" }); sx += sc[i].w; }); y -= 13;
  }
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINE }); y -= 12;

  // ───── Bank, terms, signature ─────
  const blockTop = y;
  let by = blockTop;
  const bank = [s.bank_name && `Bank: ${s.bank_name}`, s.bank_account_name && `A/c name: ${s.bank_account_name}`, s.bank_account_number && `A/c no: ${s.bank_account_number}`, s.bank_ifsc && `IFSC: ${s.bank_ifsc}`, s.bank_branch && `Branch: ${s.bank_branch}`, s.upi_id && `UPI: ${s.upi_id}`].filter(Boolean) as string[];
  if (d.showBank && bank.length) {
    if (by < 130) { page = newPage(); by = H - M; }
    text(page, "BANK DETAILS", M, by - 8, { size: 8, bold: true, color: PURPLE }); by -= 20;
    for (const l of bank) { text(page, l, M, by, { size: 8.5, color: MUTE }); by -= 10.5; }
  }
  let ty2 = blockTop;
  if (d.terms) {
    text(page, "TERMS & CONDITIONS", W / 2 - 20, ty2 - 8, { size: 8, bold: true, color: PURPLE }); ty2 -= 20;
    for (const l of wrap(d.terms, CW / 2 - 10, 8)) { text(page, l, W / 2 - 20, ty2, { size: 8, color: MUTE }); ty2 -= 10; }
  }
  const sigY = Math.min(by, ty2, blockTop) - 10;
  const sy = Math.max(sigY - 40, 70);
  text(page, `For ${s.name}`, W - M, sy + 38, { size: 8.5, bold: true, align: "r" });
  page.drawLine({ start: { x: W - M - 140, y: sy + 8 }, end: { x: W - M, y: sy + 8 }, thickness: 0.6, color: MUTE });
  text(page, "Authorised Signatory", W - M, sy - 2, { size: 8, color: MUTE, align: "r" });

  // ───── Footer + watermark on every page ─────
  const footer = d.kind === "PROFORMA INVOICE" ? "Proforma invoice — not a tax invoice." : "This is a computer-generated document.";
  pages.forEach((p, i) => {
    text(p, footer, M, 22, { size: 7.5, color: MUTE }); text(p, `Page ${i + 1} of ${pages.length}`, W - M, 22, { size: 7.5, color: MUTE, align: "r" });
    if (d.watermark) p.drawText(d.watermark, { x: 120, y: 260, size: 92, font: f.b, color: d.watermark === "CANCELLED" ? rgb(0.86, 0.15, 0.15) : rgb(0.7, 0.68, 0.78), opacity: 0.16, rotate: degrees(40) });
  });
  return pdf.save();
}
