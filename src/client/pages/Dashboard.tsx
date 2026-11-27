import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDownRight, ArrowUpRight, Building2, CalendarClock, CheckCircle2, FolderKanban, IndianRupee, ListChecks, Receipt, Target, TrendingUp, Users, Wallet } from "lucide-react";
import { useFetch } from "../lib/api";
import { useAuth } from "../lib/app";
import { fmtDate, fmtTime, inr, inrCompact, monthLabel, timeAgo, titleCase } from "../lib/format";
import { Badge, EmptyState, ErrorState, PageHeader, PageLoader } from "../components/ui";

const PURPLE = "#7229e0", LILAC = "#c3a6fb", GRID = "#8b86a366";

function Stat({ label, value, icon: Icon, hint, to }: { label: string; value: string | number; icon: any; hint?: string; to?: string }) {
  const body = (
    <div className="card flex items-center gap-3.5 p-4 transition-colors hover:border-brand-300 dark:hover:border-brand-500/50">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300"><Icon className="h-5 w-5" /></span>
      <div className="min-w-0"><p className="muted text-xs font-semibold leading-tight">{label}</p><p className="truncate text-xl font-extrabold leading-tight">{value}</p>{hint && <p className="muted truncate text-xs">{hint}</p>}</div>
    </div>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

const Section = ({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) => (
  <section className="card p-5"><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-bold">{title}</h2>{action}</div>{children}</section>
);

function Delta({ now, prev }: { now: number; prev: number }) {
  if (!prev) return <span className="muted text-xs">{now ? "New" : "—"}</span>;
  const pct = Math.round(((now - prev) / prev) * 100);
  const up = pct >= 0;
  return <span className={`inline-flex items-center gap-0.5 text-xs font-bold ${up ? "text-emerald-600" : "text-red-600"}`}>{up ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}{Math.abs(pct)}%</span>;
}

const tip = { contentStyle: { borderRadius: 10, border: "1px solid #e7e4f0", fontSize: 12 } };
const ACT_LINK = (a: any) => (a.entity_type === "lead" ? `/leads/${a.entity_id}` : a.entity_type === "client" ? `/clients/${a.entity_id}` : null);

export default function Dashboard() {
  const { user, isAdmin } = useAuth();
  const { data: d, loading, error, reload } = useFetch<any>("/dashboard");
  if (loading) return <PageLoader />;
  if (error || !d) return <ErrorState message={error ?? "No data"} onRetry={reload} />;
  const F = d.finance, s = d.stats;
  const greeting = `Welcome back, ${user?.name.split(" ")[0]}`;

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`${greeting}. Here’s where the agency stands today, ${fmtDate(d.today)}.`} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Stat label="Total leads" value={s.total_leads} icon={Target} to="/leads" />
        <Stat label="New leads this month" value={s.new_leads_month} icon={TrendingUp} to="/leads" />
        <Stat label="Total clients" value={s.total_clients} icon={Building2} to="/clients" />
        <Stat label="Active clients" value={s.active_clients} icon={Users} to="/clients" />
        <Stat label="Active projects" value={s.active_projects} icon={FolderKanban} />
        <Stat label="Completed projects" value={s.completed_projects} icon={CheckCircle2} />
        {F && <>
          <Stat label="Total revenue" value={inr(F.total_revenue)} icon={IndianRupee} hint="Invoiced, excluding GST" />
          <Stat label="Revenue this month" value={inr(F.monthly_revenue)} icon={Receipt} hint="Invoiced, excluding GST" />
          <Stat label="Pending payments" value={inr(F.pending_payments)} icon={Wallet} hint={`${F.pending_invoice_count} unpaid invoice${F.pending_invoice_count === 1 ? "" : "s"}`} />
          <Stat label="Total expenses" value={inr(F.total_expenses)} icon={ListChecks} hint={`${inr(F.monthly_expenses)} this month`} />
        </>}
      </div>

      {F && (
        <div className="mt-5 grid gap-5 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <Section title="Monthly revenue — last 12 months">
              <div className="h-64">
                <ResponsiveContainer>
                  <BarChart data={F.monthly} margin={{ left: -8, right: 4, top: 6 }}>
                    <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 3" />
                    <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={inrCompact} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} width={56} />
                    <Tooltip {...tip} formatter={(v: number, n: string) => [inr(v), n]} labelFormatter={monthLabel} />
                    <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="revenue" name="Invoiced" fill={PURPLE} radius={[4, 4, 0, 0]} maxBarSize={22} />
                    <Bar dataKey="received" name="Cash received" fill={LILAC} radius={[4, 4, 0, 0]} maxBarSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Section>
          </div>
          <Section title="Revenue comparison">
            <div className="space-y-4">
              {[["This month vs last", F.comparison.this_month, F.comparison.last_month], ["This year vs last", F.comparison.this_year, F.comparison.last_year]].map(([label, now, prev]: any) => (
                <div key={label} className="rounded-lg bg-surface-alt p-3 dark:bg-night-700">
                  <div className="flex items-center justify-between"><p className="muted text-xs font-semibold">{label}</p><Delta now={now} prev={prev} /></div>
                  <p className="mt-1 text-lg font-extrabold">{inr(now)}</p><p className="muted text-xs">Previous: {inr(prev)}</p>
                </div>
              ))}
              <div className="rounded-lg bg-surface-alt p-3 dark:bg-night-700">
                <p className="muted text-xs font-semibold">Cash received (all time)</p>
                <p className="mt-1 text-lg font-extrabold">{inr(F.cash_received)}</p><p className="muted text-xs">{inr(F.cash_received_month)} this month</p>
              </div>
            </div>
            {F.yearly.length > 0 && (
              <div className="mt-4 h-32">
                <p className="muted mb-1 text-xs font-semibold">Yearly revenue</p>
                <ResponsiveContainer><BarChart data={F.yearly} margin={{ left: -30, right: 4 }}><XAxis dataKey="year" tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} /><YAxis hide /><Tooltip {...tip} formatter={(v: number) => inr(v)} /><Bar dataKey="revenue" fill={PURPLE} radius={[4, 4, 0, 0]} maxBarSize={28} /></BarChart></ResponsiveContainer>
              </div>
            )}
          </Section>
        </div>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Section title="Follow-ups" action={<Link to="/followups" className="text-xs font-semibold text-brand-600 hover:underline">Open calendar</Link>}>
          <div className="mb-3 grid grid-cols-3 gap-2 text-center">
            {[["Today", d.followups.today, "text-brand-700 dark:text-brand-300"], ["Upcoming", d.followups.upcoming, ""], ["Overdue", d.followups.overdue, d.followups.overdue ? "text-red-600" : ""]].map(([l, n, c]: any) => (
              <div key={l} className="rounded-lg bg-surface-alt py-2 dark:bg-night-700"><p className={`text-xl font-extrabold ${c}`}>{n}</p><p className="muted text-xs">{l}</p></div>
            ))}
          </div>
          {d.followups.items.length === 0 ? <EmptyState icon={<CalendarClock className="h-5 w-5" />} title="No follow-ups due" hint="Schedule one from any lead or client profile." /> : (
            <ul className="divide-y divide-surface-line dark:divide-night-line">
              {d.followups.items.map((f: any) => (
                <li key={f.id}>
                  <Link to={f.lead_id ? `/leads/${f.lead_id}` : `/clients/${f.client_id}`} className="flex items-center justify-between gap-2 py-2.5 hover:opacity-80">
                    <div className="min-w-0"><p className="truncate text-sm font-semibold">{f.title}</p><p className="muted truncate text-xs">{f.contact_person}{f.company_name ? ` · ${f.company_name}` : ""}</p></div>
                    <div className="shrink-0 text-right"><Badge value={f.bucket === "upcoming" ? "scheduled" : f.bucket === "today" ? "pending" : "overdue"} label={f.bucket === "today" ? "Today" : f.bucket === "overdue" ? "Overdue" : "Upcoming"} /><p className="muted mt-0.5 text-xs">{fmtDate(f.due_date)} {fmtTime(f.due_time)}</p></div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Lead analytics">
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
            {[["New", d.leads.new_month], ["Converted", d.leads.converted], ["Lost", d.leads.lost], ["Conversion", `${d.leads.conversion_rate}%`]].map(([l, n]: any) => (
              <div key={l} className="rounded-lg bg-surface-alt py-2 text-center dark:bg-night-700"><p className="text-lg font-extrabold">{n}</p><p className="muted text-xs">{l}</p></div>
            ))}
          </div>
          <p className="muted mb-1 text-xs font-semibold">New vs converted — last 6 months</p>
          <div className="h-40">
            <ResponsiveContainer>
              <LineChart data={d.leads.monthly} margin={{ left: -28, right: 8, top: 4 }}>
                <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 3" />
                <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} />
                <Tooltip {...tip} labelFormatter={monthLabel} />
                <Line type="monotone" dataKey="new" name="New" stroke={PURPLE} strokeWidth={2.5} dot={false} />
                <Line type="monotone" dataKey="converted" name="Converted" stroke="#10b981" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="muted mt-2 text-xs">Conversion rate = converted leads ÷ all leads{isAdmin ? "" : " assigned to you"}.</p>
        </Section>

        <Section title="Project overview">
          {(["not_started", "in_progress", "waiting_for_client", "under_review", "completed", "on_hold"] as const).every((k) => !d.projects.by_status[k]) ? (
            <EmptyState icon={<FolderKanban className="h-5 w-5" />} title="No projects yet" hint="Projects appear here once they are created for a client." />
          ) : (
            <ul className="space-y-2.5">
              {(["not_started", "in_progress", "waiting_for_client", "under_review", "completed", "on_hold"] as const).map((k) => {
                const n = d.projects.by_status[k] ?? 0;
                const total = Object.values(d.projects.by_status as Record<string, number>).reduce((a, b) => a + b, 0);
                return (
                  <li key={k}><div className="mb-1 flex justify-between text-sm"><span>{titleCase(k)}</span><span className="font-bold">{n}</span></div>
                    <div className="h-1.5 rounded-full bg-surface-alt dark:bg-night-700"><div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${total ? (n / total) * 100 : 0}%` }} /></div></li>
                );
              })}
            </ul>
          )}
        </Section>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        {F && (
          <div className="lg:col-span-2">
            <Section title="Financial overview">
              <div className="grid gap-5 md:grid-cols-2">
                <div>
                  <p className="muted mb-1 text-xs font-semibold">Pending invoices</p>
                  {F.pending_invoices.length === 0 ? <p className="muted py-4 text-sm">No unpaid invoices.</p> : (
                    <ul className="divide-y divide-surface-line dark:divide-night-line">{F.pending_invoices.map((i: any) => (
                      <li key={i.id}><Link to={`/invoices/tax/${i.id}`} className="flex items-center justify-between gap-2 py-2 hover:opacity-80"><div className="min-w-0"><p className="truncate text-sm font-semibold">{i.invoice_number}</p><p className="muted truncate text-xs">{i.client_name}</p></div><p className="text-sm font-bold">{inr(i.balance)}</p></Link></li>
                    ))}</ul>
                  )}
                </div>
                <div>
                  <p className="muted mb-1 text-xs font-semibold">Recent payments</p>
                  {F.recent_payments.length === 0 ? <p className="muted py-4 text-sm">No payments recorded yet.</p> : (
                    <ul className="divide-y divide-surface-line dark:divide-night-line">{F.recent_payments.map((p: any) => (
                      <li key={p.id} className="flex items-center justify-between gap-2 py-2"><div className="min-w-0"><p className="truncate text-sm font-semibold">{p.client_name}</p><p className="muted truncate text-xs">{fmtDate(p.payment_date)} · {titleCase(p.method)}</p></div><p className="text-sm font-bold text-emerald-600">{inr(p.amount)}</p></li>
                    ))}</ul>
                  )}
                </div>
              </div>
              <div className="mt-4 flex items-center justify-between rounded-lg bg-surface-alt px-4 py-3 dark:bg-night-700"><span className="text-sm font-semibold">Outstanding balance across clients</span><span className="text-lg font-extrabold">{inr(F.pending_payments)}</span></div>
            </Section>
          </div>
        )}
        <div className={F ? "" : "lg:col-span-3"}>
          <Section title="Recent activity">
            {d.activities.length === 0 ? <EmptyState title="Nothing yet" hint="New leads, clients and conversions will show up here." /> : (
              <ul className="space-y-3">{d.activities.map((a: any) => {
                const to = ACT_LINK(a);
                const inner = <><p className="text-sm font-semibold">{a.title}</p><p className="muted text-xs">{a.user_name ?? "System"} · {timeAgo(a.created_at)}</p></>;
                return <li key={a.id} className="border-l-2 border-brand-200 pl-3 dark:border-brand-500/40">{to ? <Link to={to} className="block hover:opacity-80">{inner}</Link> : inner}</li>;
              })}</ul>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}
