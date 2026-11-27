import { PDFDocument, PDFFont, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import latin400 from "../fonts/noto-latin-400.woff";
import latin700 from "../fonts/noto-latin-700.woff";
import ext400 from "../fonts/noto-latin-ext-400.woff";
import ext700 from "../fonts/noto-latin-ext-700.woff";
import type { Report, Col } from "./reports";

const PURPLE = rgb(0.447, 0.161, 0.878), INK = rgb(0.11, 0.094, 0.188), MUTE = rgb(0.38, 0.35, 0.46), LINE = rgb(0.86, 0.84, 0.92), SHADE = rgb(0.965, 0.955, 0.99);
const W = 841.89, H = 595.28, M = 28, CW = W - 2 * M;
const nf = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const cell = (v: any, c: Col): string => {
  if (v === null || v === undefined || v === "") return c.type === "text" ? "" : c.type === "number" || c.type === "money" || c.type === "percent" ? "" : "—";
  if (c.type === "money") return `${v < 0 ? "-" : ""}${nf.format(Math.abs(v) / 100)}`;
  if (c.type === "percent") return `${v}%`;
  if (c.type === "date") return fmtDate(String(v));
  if (c.type === "number") return Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 });
  return String(v);
};

export async function renderReportPdf(r: Report, business: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit); pdf.setTitle(`${business} — ${r.title}`); pdf.setProducer("Webjal CRM");
  const f = { r: await pdf.embedFont(latin400, { subset: true }), b: await pdf.embedFont(latin700, { subset: true }), rx: await pdf.embedFont(ext400, { subset: true }), bx: await pdf.embedFont(ext700, { subset: true }) };
  const runs = (t: string, bold: boolean): [string, PDFFont][] => t.split(/(₹)/).filter(Boolean).map((s) => [s, s === "₹" ? (bold ? f.bx : f.rx) : bold ? f.b : f.r]);
  const width = (t: string, size: number, bold = false) => runs(t, bold).reduce((a, [s, fo]) => a + fo.widthOfTextAtSize(s, size), 0);
  const ellipsize = (t: string, max: number, size: number, bold: boolean) => { if (width(t, size, bold) <= max) return t; let s = t; while (s.length > 1 && width(`${s}…`, size, bold) > max) s = s.slice(0, -1); return `${s}…`; };
  const pages: ReturnType<typeof pdf.addPage>[] = [];
  const text = (p: (typeof pages)[number], t: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; align?: "l" | "r" } = {}) => {
    const size = o.size ?? 8.5; let cx = o.align === "r" ? x - width(t, size, o.bold) : x;
    for (const [s, fo] of runs(t, !!o.bold)) { p.drawText(s, { x: cx, y, size, font: fo, color: o.color ?? INK }); cx += fo.widthOfTextAtSize(s, size); }
  };

  // Column widths: share the page by content weight, with a floor so numbers never collide.
  const weights = r.columns.map((c) => ({ text: 3, date: 1.5, money: 1.7, number: 1.1, percent: 1.2 }[c.type]));
  const unit = CW / weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => w * unit);
  const xs: number[] = []; widths.reduce((x, w) => { xs.push(x); return x + w; }, M);
  const label = (c: Col) => (c.type === "money" ? `${c.label} (₹)` : c.label);

  let page = pdf.addPage([W, H]); pages.push(page);
  let y = H - M;
  text(page, business, M, y - 12, { size: 9, color: MUTE });
  text(page, r.title, M, y - 30, { size: 17, bold: true, color: PURPLE });
  text(page, r.subtitle, M, y - 44, { size: 9, color: MUTE });
  y -= 60;
  const head = () => {
    page.drawRectangle({ x: M, y: y - 18, width: CW, height: 18, color: PURPLE });
    r.columns.forEach((c, i) => { const t = ellipsize(label(c), widths[i] - 8, 8, true); text(page, t, c.type === "text" || c.type === "date" ? xs[i] + 4 : xs[i] + widths[i] - 4, y - 12, { size: 8, bold: true, color: rgb(1, 1, 1), align: c.type === "text" || c.type === "date" ? "l" : "r" }); });
    y -= 18;
  };
  head();
  const row = (data: Record<string, any>, bold: boolean, zebra: boolean) => {
    if (y - 17 < 50) { page = pdf.addPage([W, H]); pages.push(page); y = H - M; head(); }
    if (zebra) page.drawRectangle({ x: M, y: y - 17, width: CW, height: 17, color: SHADE });
    if (bold) page.drawLine({ start: { x: M, y: y }, end: { x: W - M, y }, thickness: 0.8, color: PURPLE });
    r.columns.forEach((c, i) => { const t = ellipsize(cell(data[c.key], c), widths[i] - 8, 8.5, bold); text(page, t, c.type === "text" || c.type === "date" ? xs[i] + 4 : xs[i] + widths[i] - 4, y - 12, { size: 8.5, bold, align: c.type === "text" || c.type === "date" ? "l" : "r" }); });
    y -= 17; if (!bold) page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.3, color: LINE });
  };
  if (r.rows.length === 0) { text(page, "No data for this period.", M + 4, y - 16, { size: 10, color: MUTE }); y -= 28; }
  r.rows.forEach((d, i) => row(d, false, i % 2 === 1));
  if (r.totals) row(r.totals, true, false);
  y -= 12;
  for (const n of r.notes) {
    const words = n.split(" "); let line = "";
    const lines: string[] = [];
    for (const w of words) { const c = line ? `${line} ${w}` : w; if (width(c, 8) <= CW) line = c; else { lines.push(line); line = w; } } lines.push(line);
    for (const l of lines) { if (y < 44) { page = pdf.addPage([W, H]); pages.push(page); y = H - M; } text(page, l, M, y - 8, { size: 8, color: MUTE }); y -= 11; }
  }
  const stamp = `Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`;
  pages.forEach((p, i) => { text(p, stamp, M, 18, { size: 7.5, color: MUTE }); text(p, `Page ${i + 1} of ${pages.length}`, W - M, 18, { size: 7.5, color: MUTE, align: "r" }); });
  return pdf.save();
}
