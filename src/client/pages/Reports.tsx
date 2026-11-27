import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3, Download, FileSpreadsheet, Printer } from "lucide-react";
import { useFetch } from "../lib/api";
import { addDaysStr, fmtDate, inr, inrCompact, todayStr } from "../lib/format";
import { EmptyState, ErrorState, PageHeader, Spinner } from "../components/ui";
import { PdfPreviewModal } from "../components/PdfPreview";

type Col = { key: string; label: string; type: "text" | "date" | "money" | "number" | "percent" };
const COLORS = ["#7229e0", "#f59e0b", "#10b981", "#c3a6fb"];
const cellText = (v: any, c: Col) => (v === null || v === undefined || v === "" ? "" : c.type === "money" ? inr(v) : c.type === "percent" ? `${v}%` : c.type === "date" ? fmtDate(v) : c.type === "number" ? Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 }) : String(v));

function range(preset: string, today: string, month: string, year: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const fyStartYear = m >= 4 ? y : y - 1;
  switch (preset) {
    case "this_month": return { from: `${today.slice(0, 7)}-01`, to: today };
    case "last_month": { const d = new Date(Date.UTC(y, m - 2, 1)); const f = d.toISOString().slice(0, 10); return { from: f, to: addDaysStr(`${today.slice(0, 7)}-01`, -1) }; }
    case "this_fy": return { from: `${fyStartYear}-04-01`, to: today };
    case "last_fy": return { from: `${fyStartYear - 1}-04-01`, to: `${fyStartYear}-03-31` };
    case "month": { const [yy, mm] = month.split("-").map(Number); return { from: `${month}-01`, to: new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10) }; }
    case "year": return { from: `${year}-01-01`, to: `${year}-12-31` };
    default: { const d = new Date(Date.UTC(y, m - 12, 1)); return { from: d.toISOString().slice(0, 10), to: today }; } // last 12 months
  }
}

export default function Reports() {
  const catalogue = useFetch<any>("/reports");
  const today = todayStr();
  const [type, setType] = useState("monthly_revenue");
  const [preset, setPreset] = useState("last_12");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [year, setYear] = useState(today.slice(0, 4));
  const [custom, setCustom] = useState({ from: `${today.slice(0, 4)}-04-01`, to: today });
  const [group, setGroup] = useState("");
  const [preview, setPreview] = useState(false);
  const meta = catalogue.data?.reports.find((r: any) => r.type === type);
  const r = preset === "custom" ? custom : range(preset, today, month, year);
  const qs = new URLSearchParams({ from: r.from, to: r.to }); if (meta?.groups) qs.set("group", group || meta.groups[0].id);
  const { data, loading, error, reload } = useFetch<any>(catalogue.data ? `/reports/${type}?${qs}` : null);
  const rep = data?.report;
  const href = (format: string, extra = "") => `/api/reports/${type}?${qs}&format=${format}${extra}`;
  const years = useMemo(() => Array.from({ length: 6 }, (_, i) => String(Number(today.slice(0, 4)) - i)), [today]);
  const tip = { contentStyle: { borderRadius: 10, border: "1px solid #e7e4f0", fontSize: 12 } };
  const moneyChart = rep?.chart?.series.some((s: any) => rep.columns.find((c: Col) => c.key === s.key)?.type === "money");

  return (
    <>
      <PageHeader title="Reports" subtitle="Live from your records. Export to CSV or PDF, or print."
        actions={rep && <><a className="btn-secondary" href={href("csv")}><FileSpreadsheet className="h-4 w-4" />CSV</a><a className="btn-secondary" href={href("pdf", "&download=1")}><Download className="h-4 w-4" />PDF</a><button className="btn-primary" onClick={() => setPreview(true)}><Printer className="h-4 w-4" />Print</button></>} />
      <div className="grid gap-5 lg:grid-cols-4">
        <nav aria-label="Reports" className="lg:col-span-1">
          <select className="input lg:hidden" value={type} onChange={(e) => { setType(e.target.value); setGroup(""); }} aria-label="Choose a report">{catalogue.data?.reports.map((x: any) => <option key={x.type} value={x.type}>{x.title}</option>)}</select>
          <ul className="card hidden divide-y divide-surface-line overflow-hidden dark:divide-night-line lg:block">
            {catalogue.data?.reports.map((x: any) => (
              <li key={x.type}><button onClick={() => { setType(x.type); setGroup(""); }} className={`w-full px-4 py-3 text-left transition-colors ${type === x.type ? "bg-brand-50 dark:bg-brand-500/15" : "hover:bg-surface-alt dark:hover:bg-night-700"}`}>
                <p className={`text-sm font-bold ${type === x.type ? "text-brand-700 dark:text-brand-200" : ""}`}>{x.title}</p><p className="muted text-xs">{x.description}</p></button></li>))}
          </ul>
        </nav>
        <div className="space-y-4 lg:col-span-3">
          <div className="card grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
            {meta?.ranged !== false ? <>
              <div><label className="label" htmlFor="rp-preset">Period</label>
                <select id="rp-preset" className="input" value={preset} onChange={(e) => setPreset(e.target.value)}><option value="this_month">This month</option><option value="last_month">Last month</option><option value="this_fy">This financial year</option><option value="last_fy">Last financial year</option><option value="last_12">Last 12 months</option><option value="month">A specific month…</option><option value="year">A calendar year…</option><option value="custom">Custom range…</option></select></div>
              {preset === "month" && <div><label className="label" htmlFor="rp-month">Month</label><input id="rp-month" type="month" className="input" value={month} onChange={(e) => setMonth(e.target.value)} max={today.slice(0, 7)} /></div>}
              {preset === "year" && <div><label className="label" htmlFor="rp-year">Year</label><select id="rp-year" className="input" value={year} onChange={(e) => setYear(e.target.value)}>{years.map((y) => <option key={y}>{y}</option>)}</select></div>}
              {preset === "custom" && <><div><label className="label" htmlFor="rp-from">From</label><input id="rp-from" type="date" className="input" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></div><div><label className="label" htmlFor="rp-to">To</label><input id="rp-to" type="date" className="input" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></div></>}
            </> : <p className="muted self-center text-sm sm:col-span-2">This report shows the position as of today, so it has no date range.</p>}
            {meta?.groups && <div><label className="label" htmlFor="rp-group">Group</label><select id="rp-group" className="input" value={group || meta.groups[0].id} onChange={(e) => setGroup(e.target.value)}>{meta.groups.map((g: any) => <option key={g.id} value={g.id}>{g.label}</option>)}</select></div>}
          </div>

          {error ? <ErrorState message={error} onRetry={reload} /> : !rep ? <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div> : (
            <div className={loading ? "opacity-60" : ""}>
              <div className="mb-3"><h2 className="text-lg font-extrabold">{rep.title}</h2><p className="muted text-sm">{rep.subtitle}</p></div>
              {rep.chart && rep.rows.length > 0 && (
                <section className="card mb-4 p-5"><div className="h-64"><ResponsiveContainer><BarChart data={rep.rows} margin={{ left: -8, right: 4 }}>
                  <CartesianGrid vertical={false} stroke="#8b86a366" strokeDasharray="3 3" /><XAxis dataKey={rep.chart.x} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                  <YAxis tickFormatter={moneyChart ? inrCompact : undefined} allowDecimals={false} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} width={moneyChart ? 56 : 36} />
                  <Tooltip {...tip} formatter={(v: number) => (moneyChart ? inr(v) : v)} /><Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                  {rep.chart.series.map((s: any, i: number) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={COLORS[i % COLORS.length]} radius={[4, 4, 0, 0]} maxBarSize={22} />)}</BarChart></ResponsiveContainer></div></section>
              )}
              <div className="card overflow-hidden">
                {rep.rows.length === 0 ? <EmptyState icon={<BarChart3 className="h-5 w-5" />} title="No data for this period" hint="Try a wider date range." /> : (
                  <div className="overflow-x-auto"><table className="w-full">
                    <thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr>{rep.columns.map((c: Col) => <th key={c.key} className={`th ${["money", "number", "percent"].includes(c.type) ? "text-right" : ""}`}>{c.label}</th>)}</tr></thead>
                    <tbody className="divide-y divide-surface-line dark:divide-night-line">{rep.rows.map((row: any, i: number) => <tr key={i}>{rep.columns.map((c: Col) => <td key={c.key} className={`td ${["money", "number", "percent"].includes(c.type) ? "text-right tabular-nums" : ""}`}>{cellText(row[c.key], c) || <span className="text-ink-mute">—</span>}</td>)}</tr>)}</tbody>
                    {rep.totals && <tfoot><tr className="border-t-2 border-brand-300 bg-surface-alt font-bold dark:border-brand-500/50 dark:bg-night-700/50">{rep.columns.map((c: Col) => <td key={c.key} className={`td ${["money", "number", "percent"].includes(c.type) ? "text-right tabular-nums" : ""}`}>{cellText(rep.totals[c.key], c)}</td>)}</tr></tfoot>}
                  </table></div>
                )}
              </div>
              {rep.notes.map((n: string) => <p key={n} className="muted mt-2 text-xs">{n}</p>)}
            </div>
          )}
        </div>
      </div>
      {preview && <PdfPreviewModal url={href("pdf")} title={`${rep?.title ?? "Report"} — print preview`} onClose={() => setPreview(false)} />}
    </>
  );
}
