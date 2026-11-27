import { Hono } from "hono";
import type { AppContext } from "../types";
import { audit, fail, getSetting } from "../lib/util";
import { REPORTS, buildReport, parseParams, toCsv } from "../lib/reports";
import { renderReportPdf } from "../lib/reportpdf";
import { requireAdmin } from "../middleware";

const reports = new Hono<AppContext>();
reports.use("*", requireAdmin);

reports.get("/", (c) => c.json({ reports: REPORTS }));

reports.get("/:type", async (c) => {
  const type = c.req.param("type");
  const p = await parseParams(c.env.DB, (k) => c.req.query(k));
  const r = await buildReport(c.env.DB, type, p);
  if (!r) return fail(404, "Unknown report");
  const format = c.req.query("format") ?? "json";
  if (format === "json") return c.json({ report: r, params: { from: p.from, to: p.to, group: p.group, today: p.today } });
  const business = await getSetting(c.env.DB, "agency_name", "Webjal Studios");
  const base = `webjal-${type}${p.group ? `-${p.group}` : ""}-${p.from}_to_${p.to}`;
  await audit(c, "report.exported", "report", null, { type, format, from: p.from, to: p.to });
  if (format === "csv") return new Response(toCsv(r, business), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${base}.csv"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  if (format === "pdf") {
    const bytes = await renderReportPdf(r, business);
    return new Response(bytes as unknown as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${c.req.query("download") === "1" ? "attachment" : "inline"}; filename="${base}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  }
  return fail(400, "format must be json, csv or pdf");
});

export default reports;
