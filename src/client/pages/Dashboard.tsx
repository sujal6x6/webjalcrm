import { Link } from "react-router-dom";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDownRight, ArrowUpRight, Building2, CalendarClock, CheckCircle2, FolderKanban, IndianRupee, ListChecks, Receipt, Target, TrendingUp, Users, Wallet } from "lucide-react";
import { useFetch } from "../lib/api";
import { useAuth } from "../lib/app";
import { fmtDate, fmtTime, inr, inrCompact, monthLabel, timeAgo, titleCase } from "../lib/format";
import { Badge, EmptyState, ErrorState, PageHeader, PageLoader } from "../components/ui";

const PURPLE = "#7229e0", TEAL = "#0d9488", GRID = "#8b86a366";

function Stat({ label, value, icon: Icon, hint, to }: { label: string; value: string | number; icon: any; hint?: string; to?: string }) {
  const body = (
    <div className="card flex h-full flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-4 transition-shadow hover:shadow-md hover:border-brand-300 dark:hover:border-brand-500/50">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300"><Icon className="h-5 w-5" /></span>
      <div className="min-w-0"><p className="muted text-xs font-semibold leading-tight">{label}</p><p className="break-words text-lg font-extrabold leading-tight sm:text-xl">{value}</p>{hint && <p className="muted text-xs">{hint}</p>}</div>
    </div>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

const Section = ({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) => (
  <section className="card min-w-0 p-4 sm:p-5"><div className="mb-3 flex items-center justify-between"><h2 className="text-base font-extrabold">{title}</h2>{action}</div>{children}</section>
);

function Delta({ now, prev }: { now: number; prev: number }) {
  if (!prev) return <span className="muted text-xs">{now ? "New" : "—"}</span>;
  const pct = Math.round(((now - prev) / prev) * 100);
  const up = pct >= 0;
  return <span className={`inline-flex items-center gap-0.5 text-xs font-bold ${up ? "text-emerald-600" : "text-red-600"}`}>{up ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}{Math.abs(pct)}%</span>;
}

const tip = { contentStyle: { borderRadius: 10, border: "1px solid #e7e4f0", fontSize: 12, color: "#1c1830" } };
const projectColors = ["#94a3b8", PURPLE, "#e8a334", "#5183e7", TEAL, "#df597c"];
const ACT_LINK = (a: any) => (a.entity_type === "lead" ? `/leads/${a.entity_id}` : a.entity_type === "client" ? `/clients/${a.entity_id}` : null);

export default function Dashboard() {
  const { user, isAdmin } = useAuth();
  const { data: d, loading, error, reload } = useFetch<any>("/dashboard");
  if (loading) return <PageLoader />;
  if (error || !d) return <ErrorState message={error ?? "No data"} onRetry={reload} />;
  const F = d.finance, s = d.stats;
  const animate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const motion = { isAnimationActive: animate, animationDuration: 650, animationEasing: "ease-out" as const };
  const projects = ["not_started", "in_progress", "waiting_for_client", "under_review", "completed", "on_hold"]
    .map((key, index) => ({ name: titleCase(key), count: Number(d.projects.by_status[key] ?? 0), color: projectColors[index] }))
    .filter((project) => project.count > 0);
  const projectTotal = projects.reduce((sum, project) => sum + project.count, 0);
  const followups = [
    { name: "Today", count: d.followups.today, color: PURPLE },
    { name: "Upcoming", count: d.followups.upcoming, color: "#5183e7" },
    { name: "Overdue", count: d.followups.overdue, color: "#df597c" },
  ];
  const greeting = `Welcome back, ${user?.name.split(" ")[0]}`;

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`${greeting}. Here’s where the agency stands today, ${fmtDate(d.today)}.`} />

      <div className="dashboard-stats grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Stat label="Total leads" value={s.total_leads} icon={Target} to="/leads" />
        <Stat label="New leads this month" value={s.new_leads_month} icon={TrendingUp} to="/leads" />
        <Stat label="Total clients" value={s.total_clients} icon={Building2} to="/clients" />
        <Stat label="Active clients" value={s.active_clients} icon={Users} to="/clients" />
        <Stat label="Active projects" value={s.active_projects} icon={FolderKanban} to="/projects" />
        <Stat label="Completed projects" value={s.completed_projects} icon={CheckCircle2} to="/projects" />
        {F && <>
          <Stat label="Total revenue" value={inr(F.total_revenue)} icon={IndianRupee} hint="Invoiced, excluding GST" />
          <Stat label="Revenue this month" value={inr(F.monthly_revenue)} icon={Receipt} hint="Invoiced, excluding GST" />
          <Stat label="Pending payments" value={inr(F.pending_payments)} icon={Wallet} hint={`${F.pending_invoice_count} unpaid invoice${F.pending_invoice_count === 1 ? "" : "s"}`} />
          <Stat label="Total expenses" value={inr(F.total_expenses)} icon={ListChecks} hint={`${inr(F.monthly_expenses)} this month`} />
        </>}
      </div>

      {F && (
        <div className="mt-5 grid gap-5 lg:grid-cols-3">
          <div className="min-w-0 lg:col-span-2">
            <Section title="Monthly revenue — last 12 months">
              <div className="h-72 sm:h-80">
                <ResponsiveContainer>
                  <AreaChart data={F.monthly} margin={{ left: -8, right: 4, top: 6 }}>
                    <defs>
                      {[["invoiced", PURPLE], ["cash", TEAL]].map(([id, color]) => (
                        <linearGradient key={id} id={id} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={color} stopOpacity={0.25} />
                          <stop offset="100%" stopColor={color} stopOpacity={0.02} />
                        </linearGradient>
                      ))}
                    </defs>
                    <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 3" />
                    <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={inrCompact} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} width={56} />
                    <Tooltip {...tip} formatter={(v: number, n: string) => [inr(v), n]} labelFormatter={monthLabel} />
                    <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                    <Area {...motion} type="monotone" dataKey="revenue" name="Invoiced" stroke={PURPLE} strokeWidth={3} fill="url(#invoiced)" />
                    <Area {...motion} type="monotone" dataKey="received" name="Cash received" stroke={TEAL} strokeWidth={3} fill="url(#cash)" />
                  </AreaChart>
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
              <div className="mt-4">
                <p className="muted mb-1 text-xs font-semibold">Yearly revenue</p>
                <ResponsiveContainer height={120}><BarChart data={F.yearly} margin={{ left: -30, right: 4 }}><XAxis dataKey="year" tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} /><YAxis hide /><Tooltip {...tip} formatter={(v: number) => inr(v)} /><Bar {...motion} dataKey="revenue" fill={PURPLE} radius={[4, 4, 0, 0]} maxBarSize={28} /></BarChart></ResponsiveContainer>
              </div>
            )}
          </Section>
        </div>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Section title="Follow-ups" action={<Link to="/followups" className="text-xs font-semibold text-brand-600 hover:underline">Open calendar</Link>}>
          <div className="mb-3 grid grid-cols-3 gap-2 text-center">
            {followups.map(({ name, count, color }) => (
              <div key={name} className="rounded-lg bg-surface-alt py-2 dark:bg-night-700">
                <p className="text-xl font-extrabold">{count}</p>
                <p className="muted text-xs"><span className="mr-1 inline-block size-2 rounded-full" style={{ backgroundColor: color }} />{name}</p>
              </div>
            ))}
          </div>
          {followups.some(({ count }) => count > 0) && (
            <div className="mb-4 flex h-2 overflow-hidden rounded-full" aria-hidden="true">
              {followups.map(({ name, count, color }) => (
                <span key={name} className="dashboard-segment" style={{ flex: count, backgroundColor: color }} />
              ))}
            </div>
          )}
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
          <div className="h-56">
            <ResponsiveContainer>
              <BarChart data={d.leads.monthly} margin={{ left: -28, right: 8, top: 4 }}>
                <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 3" />
                <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} />
                <Tooltip {...tip} labelFormatter={monthLabel} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                <Bar {...motion} dataKey="new" name="New" fill={PURPLE} radius={[5, 5, 0, 0]} maxBarSize={24} />
                <Bar {...motion} dataKey="converted" name="Converted" fill={TEAL} radius={[5, 5, 0, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="muted mt-2 text-xs">Conversion rate = converted leads ÷ all leads{isAdmin ? "" : " assigned to you"}.</p>
        </Section>

        <Section title="Project overview">
          {projectTotal === 0 ? (
            <EmptyState icon={<FolderKanban className="h-5 w-5" />} title="No projects yet" hint="Projects appear here once they are created for a client." />
          ) : (
            <>
              <div className="relative h-48">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie {...motion} data={projects} dataKey="count" nameKey="name" innerRadius={59} outerRadius={83}
                      paddingAngle={projects.length > 1 ? 2 : 0} stroke="none">
                      {projects.map(({ name, color }) => <Cell key={name} fill={color} />)}
                    </Pie>
                    <Tooltip {...tip} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-3xl font-extrabold">{projectTotal}</span>
                  <span className="muted text-xs">Projects</span>
                </div>
              </div>
              <ul className="space-y-2">
                {projects.map(({ name, count, color }) => (
                  <li key={name} className="flex items-center gap-2 text-sm">
                    <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
                    <span>{name}</span><span className="ml-auto font-bold">{count}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        {F && (
          <div className="min-w-0 lg:col-span-2">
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
