import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CalendarCheck, CalendarClock, CalendarDays, ChevronLeft, ChevronRight, CircleAlert, ListChecks, Plus, Search } from "lucide-react";
import { patch, useFetch } from "../lib/api";
import { useAuth, useToast } from "../lib/app";
import { FOLLOWUP_TYPES, PRIORITIES, addDaysStr, fmtDate, fmtTime, monthLabel, titleCase } from "../lib/format";
import { Badge, EmptyState, ErrorState, PageHeader, Pagination, Spinner, Tabs, useDebounced } from "../components/ui";
import { FollowupDetailModal, FollowupEditor } from "../components/Followups";

type View = "month" | "week" | "day" | "list";
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const dt = (d: string) => new Date(`${d}T00:00:00Z`);
const dow = (d: string) => dt(d).getUTCDay();
const weekStart = (d: string) => addDaysStr(d, -dow(d));
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const shiftMonth = (d: string, n: number) => { const x = dt(monthStart(d)); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

const CHIP: Record<string, string> = {
  scheduled: "border-brand-300 bg-brand-50 text-brand-800 dark:border-brand-500/40 dark:bg-brand-500/20 dark:text-brand-100",
  rescheduled: "border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-500/40 dark:bg-indigo-500/20 dark:text-indigo-100",
  pending: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-100",
  completed: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-100",
  overdue: "border-red-300 bg-red-50 text-red-800 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-100",
  cancelled: "border-slate-200 bg-slate-50 text-slate-500 line-through dark:border-slate-600 dark:bg-slate-500/10 dark:text-slate-400",
};
const isOpen = (f: any) => ["scheduled", "pending", "rescheduled"].includes(f.status);

function Chip({ f, onOpen, onDragStart, full }: { f: any; onOpen: (f: any) => void; onDragStart: (e: React.DragEvent, f: any) => void; full?: boolean }) {
  return (
    <button type="button" draggable={isOpen(f)} onDragStart={(e) => onDragStart(e, f)} onClick={(e) => { e.stopPropagation(); onOpen(f); }}
      title={`${f.title} — ${f.contact_person ?? ""}`}
      className={`flex w-full min-w-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-left text-xs font-semibold ${isOpen(f) ? "cursor-grab active:cursor-grabbing" : ""} ${CHIP[f.display_status] ?? CHIP.scheduled}`}>
      {f.due_time && <span className="shrink-0 opacity-80">{fmtTime(f.due_time).replace(" ", "").toLowerCase()}</span>}
      <span className="truncate">{f.title}</span>
      {full && f.contact_person && <span className="ml-auto hidden shrink-0 opacity-70 xl:inline">{f.contact_person}</span>}
    </button>
  );
}

function Counter({ label, value, icon: Icon, tone = "" }: { label: string; value: number; icon: any; tone?: string }) {
  return (
    <div className="card flex items-center gap-3 p-4">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${tone || "bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300"}`}><Icon className="h-5 w-5" /></span>
      <div><p className="muted text-xs font-semibold leading-tight">{label}</p><p className="text-xl font-extrabold leading-tight">{value}</p></div>
    </div>
  );
}

function Analytics() {
  const { data: s, loading, error, reload } = useFetch<any>("/followups/summary");
  if (loading && !s) return <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div>;
  if (error || !s) return <ErrorState message={error ?? "No data"} onRetry={reload} />;
  const tip = { contentStyle: { borderRadius: 10, border: "1px solid #e7e4f0", fontSize: 12 } };
  const wk = s.weekly.map((w: any) => ({ ...w, label: fmtDate(w.week).slice(0, -5) }));
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Counter label="Follow-ups this month" value={s.month.total} icon={CalendarDays} />
        <Counter label="Completed" value={s.month.completed} icon={CalendarCheck} tone="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15" />
        <Counter label="Pending" value={s.month.pending} icon={CalendarClock} tone="bg-amber-50 text-amber-600 dark:bg-amber-500/15" />
        <Counter label="Overdue" value={s.month.overdue} icon={CircleAlert} tone="bg-red-50 text-red-600 dark:bg-red-500/15" />
        <div className="card p-4"><p className="muted text-xs font-semibold">Completion rate</p><p className="text-xl font-extrabold">{s.month.completion_pct}%</p>
          <div className="mt-2 h-1.5 rounded-full bg-surface-alt dark:bg-night-700"><div className="h-1.5 rounded-full bg-emerald-500" style={{ width: `${s.month.completion_pct}%` }} /></div></div>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {[["Weekly — last 8 weeks", wk, "label"], ["Monthly — last 6 months", s.monthly, "month"]].map(([title, data, key]: any) => (
          <section key={title} className="card p-5"><h2 className="mb-3 text-sm font-bold">{title}</h2>
            <div className="h-56"><ResponsiveContainer><BarChart data={data} margin={{ left: -24, right: 4 }}>
              <CartesianGrid vertical={false} stroke="#8b86a366" strokeDasharray="3 3" />
              <XAxis dataKey={key} tickFormatter={key === "month" ? monthLabel : undefined} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} />
              <Tooltip {...tip} labelFormatter={key === "month" ? monthLabel : undefined} /><Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="total" name="Scheduled" fill="#c3a6fb" radius={[4, 4, 0, 0]} maxBarSize={22} /><Bar dataKey="completed" name="Completed" fill="#7229e0" radius={[4, 4, 0, 0]} maxBarSize={22} />
            </BarChart></ResponsiveContainer></div></section>
        ))}
      </div>
      <section className="card p-5">
        <h2 className="mb-1 text-sm font-bold">Lead conversion after follow-up</h2>
        <p className="muted mb-3 text-sm">Of the leads that had at least one completed follow-up, how many became clients.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {[["Leads with a completed follow-up", s.conversion.leads_with_completed_followup], ["Converted to clients", s.conversion.converted], ["Conversion rate", `${s.conversion.rate}%`]].map(([l, v]: any) => (
            <div key={l} className="rounded-lg bg-surface-alt p-3 dark:bg-night-700"><p className="muted text-xs font-semibold">{l}</p><p className="text-xl font-extrabold">{v}</p></div>
          ))}
        </div>
      </section>
    </div>
  );
}

function ListView({ filters, onOpen, version }: { filters: URLSearchParams; onOpen: (f: any) => void; version: number }) {
  const [q, setQ] = useState(""); const dq = useDebounced(q); const [page, setPage] = useState(1);
  const p = new URLSearchParams(filters); p.set("page", String(page)); p.set("pageSize", "25"); p.set("_v", String(version)); if (dq.trim()) p.set("q", dq.trim());
  const { data, loading, error, reload } = useFetch<any>(`/followups?${p}`);
  return (
    <div className="card overflow-hidden">
      <div className="border-b border-surface-line p-3 dark:border-night-line"><div className="relative max-w-sm"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
        <input className="input pl-9" placeholder="Search title, contact, phone…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search follow-ups" /></div></div>
      {error ? <div className="p-6"><ErrorState message={error} onRetry={reload} /></div> : loading && !data ? <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div> : data.followups.length === 0 ? (
        <EmptyState icon={<ListChecks className="h-5 w-5" />} title="No follow-ups match" hint="Change the filters above or schedule a new follow-up." />
      ) : (
        <>
          <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}><table className="w-full min-w-[860px]">
            <thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th">When</th><th className="th">Follow-up</th><th className="th">Contact</th><th className="th">Type</th><th className="th">Priority</th><th className="th">Assigned</th><th className="th">Status</th></tr></thead>
            <tbody className="divide-y divide-surface-line dark:divide-night-line">{data.followups.map((f: any) => (
              <tr key={f.id} onClick={() => onOpen(f)} className="cursor-pointer hover:bg-surface-alt dark:hover:bg-night-700/60">
                <td className="td whitespace-nowrap">{fmtDate(f.due_date)}<p className="muted text-xs">{fmtTime(f.due_time) || "—"}</p></td>
                <td className="td font-semibold">{f.title}</td>
                <td className="td">{f.contact_person ?? "—"}<p className="muted text-xs">{f.phone ?? f.company_name ?? ""}</p></td>
                <td className="td">{titleCase(f.type)}</td><td className="td"><Badge value={f.priority} /></td><td className="td">{f.assigned_name ?? "—"}</td><td className="td"><Badge value={f.display_status} /></td>
              </tr>))}</tbody></table></div>
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

export default function FollowupsPage() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const lookups = useFetch<any>("/lookups");
  const summary = useFetch<any>("/followups/summary");
  const todayServer = summary.data?.today_date as string | undefined;
  const [top, setTop] = useState<"calendar" | "analytics">("calendar");
  const [view, setView] = useState<View>("month");
  const [cursor, setCursor] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
  const today = todayServer ?? cursor;
  const [selected, setSelected] = useState<string | null>(null);
  const [flt, setFlt] = useState({ status: "all", type: "", priority: "", assigned_to: "" });
  const [open, setOpen] = useState<any>(null);
  const [adding, setAdding] = useState<{ date?: string; time?: string } | null>(null);
  const dragged = useRef<any>(null);

  const range = useMemo(() => {
    if (view === "month") { const s = weekStart(monthStart(cursor)); return { from: s, to: addDaysStr(s, 41) }; }
    if (view === "week") { const s = weekStart(cursor); return { from: s, to: addDaysStr(s, 6) }; }
    return { from: cursor, to: cursor };
  }, [view, cursor]);
  const filterParams = new URLSearchParams(); Object.entries(flt).forEach(([k, v]) => v && v !== "all" && filterParams.set(k, v));
  const calParams = new URLSearchParams(filterParams); calParams.set("from", range.from); calParams.set("to", range.to);
  const cal = useFetch<any>(view === "list" || top === "analytics" ? null : `/followups?${calParams}`);
  const byDate = useMemo(() => { const m = new Map<string, any[]>(); (cal.data?.followups ?? []).forEach((f: any) => m.set(f.due_date, [...(m.get(f.due_date) ?? []), f])); return m; }, [cal.data]);
  const [ver, setVer] = useState(0);
  const refresh = () => { cal.reload(); summary.reload(); setVer((v) => v + 1); };

  const move = async (date: string, time?: string) => {
    const f = dragged.current; dragged.current = null;
    if (!f || (f.due_date === date && (time === undefined || f.due_time === time))) return;
    try { await patch(`/followups/${f.id}/reschedule`, time === undefined ? { due_date: date } : { due_date: date, due_time: time }); toast.ok(`Rescheduled to ${fmtDate(date)}${time ? " " + fmtTime(time) : ""}`); refresh(); }
    catch (x) { toast.err(x); }
  };
  const onDragStart = (e: React.DragEvent, f: any) => { dragged.current = f; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(f.id)); };
  const dropProps = (date: string, time?: string) => ({ onDragOver: (e: React.DragEvent) => { if (dragged.current) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }, onDrop: (e: React.DragEvent) => { e.preventDefault(); move(date, time); } });

  const step = (n: number) => setCursor(view === "month" ? shiftMonth(cursor, n) : view === "week" ? addDaysStr(cursor, 7 * n) : addDaysStr(cursor, n));
  const title = view === "month" ? `${MONTH_NAMES[Number(cursor.slice(5, 7)) - 1]} ${cursor.slice(0, 4)}` : view === "week" ? `${fmtDate(weekStart(cursor))} – ${fmtDate(addDaysStr(weekStart(cursor), 6))}` : `${DOW[dow(cursor)]}, ${fmtDate(cursor)}`;
  const C = summary.data?.counters;
  const setF = (k: keyof typeof flt) => (e: React.ChangeEvent<HTMLSelectElement>) => setFlt({ ...flt, [k]: e.target.value });

  const dayCell = (d: string, big = true) => {
    const items = byDate.get(d) ?? [];
    return (
      <div key={d} {...dropProps(d)} onClick={() => { setSelected(d); }}
        className={`group relative min-h-[96px] cursor-pointer border-b border-r border-surface-line p-1.5 transition-colors hover:bg-brand-50/40 dark:border-night-line dark:hover:bg-brand-500/5 ${d.slice(0, 7) !== cursor.slice(0, 7) && view === "month" ? "bg-surface-alt/60 dark:bg-night-900/40" : ""} ${selected === d ? "ring-2 ring-inset ring-brand-400" : ""}`}>
        <div className="mb-1 flex items-center justify-between">
          <span className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-bold ${d === today ? "bg-brand-600 text-white" : d.slice(0, 7) !== cursor.slice(0, 7) && view === "month" ? "text-ink-mute" : ""}`}>{Number(d.slice(8))}</span>
          <button type="button" aria-label={`Add follow-up on ${fmtDate(d)}`} onClick={(e) => { e.stopPropagation(); setAdding({ date: d }); }} className="rounded p-0.5 text-ink-mute opacity-0 hover:bg-brand-100 hover:text-brand-700 focus:opacity-100 group-hover:opacity-100 dark:hover:bg-brand-500/20"><Plus className="h-3.5 w-3.5" /></button>
        </div>
        <div className="space-y-1">
          {items.slice(0, big ? 3 : 20).map((f) => <Chip key={f.id} f={f} onOpen={setOpen} onDragStart={onDragStart} />)}
          {big && items.length > 3 && <button type="button" onClick={(e) => { e.stopPropagation(); setSelected(d); }} className="muted px-1 text-xs font-semibold hover:text-brand-600">+{items.length - 3} more</button>}
        </div>
      </div>
    );
  };

  const selItems = selected ? byDate.get(selected) ?? [] : [];

  return (
    <>
      <PageHeader title="Follow-ups" subtitle="Calls, meetings and reminders for every lead and client."
        actions={<button className="btn-primary" onClick={() => setAdding({})}><Plus className="h-4 w-4" />Add follow-up</button>} />
      <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-5">
        <Counter label="Today’s follow-ups" value={C?.today ?? 0} icon={CalendarDays} />
        <Counter label="Upcoming" value={C?.upcoming ?? 0} icon={CalendarClock} tone="bg-sky-50 text-sky-600 dark:bg-sky-500/15" />
        <Counter label="Overdue" value={C?.overdue ?? 0} icon={CircleAlert} tone="bg-red-50 text-red-600 dark:bg-red-500/15" />
        <Counter label="Completed this month" value={C?.completed ?? 0} icon={CalendarCheck} tone="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15" />
        <Counter label="Total scheduled" value={C?.scheduled ?? 0} icon={ListChecks} />
      </div>
      <Tabs value={top} onChange={setTop} tabs={[{ id: "calendar", label: "Calendar" }, { id: "analytics", label: "Analytics" }]} />
      {top === "analytics" ? <Analytics /> : (
        <>
          <div className="card mb-3 flex flex-wrap items-center gap-2 p-3">
            <div className="flex items-center gap-1">
              <button className="btn-secondary p-1.5" onClick={() => step(-1)} aria-label="Previous"><ChevronLeft className="h-4 w-4" /></button>
              <button className="btn-secondary" onClick={() => setCursor(today)}>Today</button>
              <button className="btn-secondary p-1.5" onClick={() => step(1)} aria-label="Next"><ChevronRight className="h-4 w-4" /></button>
            </div>
            {view !== "list" && <h2 className="mx-1 min-w-[10rem] text-base font-extrabold">{title}</h2>}
            <div className="ml-auto flex rounded-lg border border-surface-line p-0.5 dark:border-night-line" role="tablist" aria-label="Calendar view">
              {(["month", "week", "day", "list"] as View[]).map((v) => <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`rounded-md px-3 py-1 text-sm font-semibold ${view === v ? "bg-brand-600 text-white" : "muted"}`}>{titleCase(v)}</button>)}
            </div>
          </div>
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <select className="input" value={flt.status} onChange={setF("status")} aria-label="Filter by status"><option value="all">All statuses</option><option value="open">Open</option><option value="overdue">Overdue</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select>
            <select className="input" value={flt.type} onChange={setF("type")} aria-label="Filter by type"><option value="">All types</option>{FOLLOWUP_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</select>
            <select className="input" value={flt.priority} onChange={setF("priority")} aria-label="Filter by priority"><option value="">All priorities</option>{PRIORITIES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</select>
            {isAdmin ? <select className="input" value={flt.assigned_to} onChange={setF("assigned_to")} aria-label="Filter by employee"><option value="">All employees</option>{lookups.data?.employees.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</select> : <div />}
          </div>

          {view !== "list" && cal.error && <ErrorState message={cal.error} onRetry={cal.reload} />}
          {view !== "list" && !cal.error && (
            <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {[["scheduled", "Scheduled"], ["rescheduled", "Rescheduled"], ["completed", "Completed"], ["overdue", "Overdue"], ["cancelled", "Cancelled"]].map(([k, l]) => <span key={k} className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm border ${CHIP[k].split(" ").slice(0, 2).join(" ")}`} />{l}</span>)}
              <span className="muted hidden md:inline">Drag an open follow-up to another day to reschedule it.</span>
              {cal.loading && <Spinner className="h-3.5 w-3.5 text-brand-600" />}
            </div>
          )}

          {view === "month" && !cal.error && (
            <div className="card overflow-hidden">
              <div className="grid grid-cols-7 border-b border-surface-line bg-surface-alt text-center dark:border-night-line dark:bg-night-700/50">{DOW.map((d) => <div key={d} className="th text-center"><span className="hidden sm:inline">{d}</span><span className="sm:hidden">{d[0]}</span></div>)}</div>
              <div className="grid grid-cols-7 [&>div]:border-surface-line">{Array.from({ length: Math.ceil((dow(monthStart(cursor)) + new Date(Date.UTC(+cursor.slice(0, 4), +cursor.slice(5, 7), 0)).getUTCDate()) / 7) * 7 }, (_, i) => dayCell(addDaysStr(range.from, i)))}</div>
            </div>
          )}

          {view === "week" && !cal.error && (
            <div className="card overflow-hidden"><div className="grid grid-cols-1 sm:grid-cols-7">
              {Array.from({ length: 7 }, (_, i) => addDaysStr(range.from, i)).map((d) => (
                <div key={d} {...dropProps(d)} className="group min-h-[140px] border-b border-r border-surface-line p-2 dark:border-night-line sm:min-h-[320px]">
                  <div className="mb-2 flex items-center justify-between"><button type="button" onClick={() => { setCursor(d); setView("day"); }} className={`rounded-lg px-2 py-0.5 text-sm font-bold ${d === today ? "bg-brand-600 text-white" : ""}`}>{DOW[dow(d)]} {Number(d.slice(8))}</button>
                    <button type="button" aria-label={`Add follow-up on ${fmtDate(d)}`} onClick={() => setAdding({ date: d })} className="rounded p-1 text-ink-mute hover:bg-brand-100 hover:text-brand-700 dark:hover:bg-brand-500/20"><Plus className="h-4 w-4" /></button></div>
                  <div className="space-y-1">{(byDate.get(d) ?? []).map((f) => <Chip key={f.id} f={f} onOpen={setOpen} onDragStart={onDragStart} full />)}</div>
                </div>))}
            </div></div>
          )}

          {view === "day" && !cal.error && (() => {
            const items = byDate.get(cursor) ?? [];
            const untimed = items.filter((f) => !f.due_time);
            return (
              <div className="card overflow-hidden">
                <div {...dropProps(cursor)} className="border-b border-surface-line p-3 dark:border-night-line"><p className="muted mb-1.5 text-xs font-semibold">No set time</p>
                  <div className="space-y-1">{untimed.length ? untimed.map((f) => <Chip key={f.id} f={f} onOpen={setOpen} onDragStart={onDragStart} full />) : <p className="muted text-xs">None. Drop a follow-up here to clear its time.</p>}</div></div>
                {Array.from({ length: 17 }, (_, i) => i + 6).map((h) => {
                  const hh = String(h).padStart(2, "0");
                  const slot = items.filter((f) => f.due_time && f.due_time.slice(0, 2) === hh);
                  return (
                    <div key={h} {...dropProps(cursor, `${hh}:00`)} onClick={() => setAdding({ date: cursor, time: `${hh}:00` })} className="flex min-h-[48px] cursor-pointer border-b border-surface-line last:border-b-0 hover:bg-brand-50/40 dark:border-night-line dark:hover:bg-brand-500/5">
                      <div className="muted w-16 shrink-0 border-r border-surface-line p-2 text-right text-xs font-semibold dark:border-night-line">{fmtTime(`${hh}:00`)}</div>
                      <div className="min-w-0 flex-1 space-y-1 p-1.5">{slot.map((f) => <Chip key={f.id} f={f} onOpen={setOpen} onDragStart={onDragStart} full />)}</div>
                    </div>);
                })}
                {items.some((f) => f.due_time && (f.due_time < "06:00" || f.due_time >= "23:00")) && <div className="border-t border-surface-line p-3 dark:border-night-line"><p className="muted mb-1.5 text-xs font-semibold">Outside 6 AM – 11 PM</p><div className="space-y-1">{items.filter((f) => f.due_time && (f.due_time < "06:00" || f.due_time >= "23:00")).map((f) => <Chip key={f.id} f={f} onOpen={setOpen} onDragStart={onDragStart} full />)}</div></div>}
              </div>
            );
          })()}

          {view === "list" && <ListView filters={filterParams} onOpen={setOpen} version={ver} />}

          {view === "month" && selected && (
            <section className="card mt-4 p-5">
              <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-bold">{DOW[dow(selected)]}, {fmtDate(selected)}</h2>
                <div className="flex gap-2"><button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => { setCursor(selected); setView("day"); }}>Day view</button><button className="btn-primary px-2.5 py-1 text-xs" onClick={() => setAdding({ date: selected })}><Plus className="h-3.5 w-3.5" />Add follow-up</button></div></div>
              {selItems.length === 0 ? <p className="muted text-sm">No follow-ups on this day.</p> : (
                <ul className="divide-y divide-surface-line dark:divide-night-line">{selItems.map((f) => (
                  <li key={f.id}><button onClick={() => setOpen(f)} className="flex w-full flex-wrap items-center justify-between gap-2 py-2.5 text-left hover:opacity-80">
                    <div className="min-w-0"><p className="text-sm font-semibold">{fmtTime(f.due_time) || "Any time"} · {f.title}</p><p className="muted text-xs">{f.contact_person ?? ""}{f.company_name ? ` · ${f.company_name}` : ""}{f.phone ? ` · ${f.phone}` : ""} · {titleCase(f.type)}</p></div>
                    <div className="flex gap-1.5"><Badge value={f.priority} /><Badge value={f.display_status} /></div></button></li>))}</ul>
              )}
            </section>
          )}
        </>
      )}

      {adding && <FollowupEditor defaults={adding} onClose={() => setAdding(null)} onSaved={refresh} />}
      {open && <FollowupDetailModal followup={open} onClose={() => setOpen(null)} onChanged={() => { refresh(); }} />}
    </>
  );
}
