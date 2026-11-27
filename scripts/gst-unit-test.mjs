// Unit tests for the GST engine (pure functions). Run: npm run test:gst
import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const out = join(mkdtempSync(join(tmpdir(), "gst-")), "gst.mjs");
await build({ entryPoints: ["src/worker/lib/gst.ts"], bundle: true, platform: "node", format: "esm", outfile: out, logLevel: "error" });
const g = await import(pathToFileURL(out).href);
let ok = 0, bad = 0;
const eq = (n, a, b) => { if (JSON.stringify(a) === JSON.stringify(b)) ok++; else { bad++; console.log("✗", n, "got", JSON.stringify(a), "want", JSON.stringify(b)); } };
const L = (o) => ({ quantity: 1, unit_price: 0, discount: 0, tax_rate: 18, tax_treatment: "taxable", ...o });
let r = g.calcLine(L({ unit_price: 1000000 }), "intra"); eq("intra 18%", [r.taxable_value, r.cgst, r.sgst, r.igst, r.line_total], [1000000, 90000, 90000, 0, 1180000]);
r = g.calcLine(L({ unit_price: 1000000 }), "inter"); eq("inter 18%", [r.cgst, r.sgst, r.igst, r.line_total], [0, 0, 180000, 1180000]);
r = g.calcLine(L({ unit_price: 1000000, discount: 100000 }), "inter"); eq("discount before tax", [r.taxable_value, r.igst, r.line_total], [900000, 162000, 1062000]);
r = g.calcLine(L({ quantity: 2.5, unit_price: 33333 }), "inter"); eq("fractional qty half-up", [r.gross], [83333]);
r = g.calcLine(L({ unit_price: 5 }), "inter"); eq("tax rounds half-up", [r.igst], [1]);
r = g.calcLine(L({ unit_price: 10001, tax_rate: 5 }), "intra"); eq("5% split", [r.cgst, r.sgst, r.tax], [250, 250, 500]);
for (const t of ["exempt", "zero_rated"]) { r = g.calcLine(L({ unit_price: 1000000, tax_treatment: t }), "intra"); eq(t, [r.tax, r.line_total], [0, 1000000]); }
r = g.calcLine(L({ quantity: 99999.999, unit_price: 9999999999, tax_rate: 28 }), "inter"); eq("huge values stay exact", Number.isSafeInteger(r.igst), true);
for (const [n, line] of [["over-discount", L({ unit_price: 100, discount: 200 })], ["4dp quantity", L({ quantity: 1.0005, unit_price: 100 })], ["zero quantity", L({ quantity: 0, unit_price: 100 })]]) { try { g.calcLine(line, "intra"); bad++; console.log("✗", n, "allowed"); } catch { ok++; } }
const lines = [g.calcLine(L({ unit_price: 123456 }), "intra"), g.calcLine(L({ unit_price: 7777, tax_rate: 12 }), "intra")];
let t = g.sumTotals(lines, false); eq("totals add up", t.grand_total, t.taxable_total + t.cgst_total + t.sgst_total + t.igst_total);
t = g.sumTotals(lines, true); eq("round-off → whole rupee", t.grand_total % 100, 0); eq("round-off consistent", t.grand_total, t.taxable_total + t.tax_total + t.round_off);
eq("FY Nov", g.fiscalYear("2026-11-21"), "26-27"); eq("FY Mar 31", g.fiscalYear("2027-03-31"), "26-27"); eq("FY Apr 1", g.fiscalYear("2027-04-01"), "27-28"); eq("FY start", g.fyStart("2027-02-01"), "2026-04-01");
eq("doc number", g.formatDocNumber("INV", "26-27", 7), "INV/26-27/0007"); eq("number ≤ 16 chars (GST rule)", g.formatDocNumber("INV", "26-27", 7).length <= 16, true);
eq("words 0", g.amountInWords(0), "Rupees Zero Only"); eq("words 11800", g.amountInWords(1180000), "Rupees Eleven Thousand Eight Hundred Only");
eq("words lakh", g.amountInWords(12345600), "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six Only");
eq("words crore+paise", g.amountInWords(1234567805), "Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight and Five Paise Only");
eq("UP code", g.stateCodeFor("Uttar Pradesh"), "09"); eq("trim/case", g.stateCodeFor(" delhi "), "07"); eq("unknown state", g.stateCodeFor("Atlantis"), null);
console.log(`${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
