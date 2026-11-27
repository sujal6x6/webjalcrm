import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowDown, ArrowUp, Plus, Search, UserRound } from "lucide-react";
import { useFetch } from "../lib/api";
import { useAuth } from "../lib/app";
import { LEAD_STATUSES, PRIORITIES, fmtDate, inr, titleCase } from "../lib/format";
import { Badge, EmptyState, ErrorState, PageHeader, Pagination, Spinner, useDebounced } from "../components/ui";
import LeadForm from "../components/LeadForm";

const SORTS = [["created_at", "Date added"], ["name", "Name"], ["status", "Status"], ["priority", "Priority"], ["budget", "Budget"], ["next_followup", "Next follow-up"]];

export default function Leads() {
  const { isAdmin } = useAuth();
  const nav = useNavigate();
  const lookups = useFetch<any>("/lookups");
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [flt, setFlt] = useState({ status: "", source: "", service_id: "", assigned_to: "", priority: "" });
  const [sort, setSort] = useState("created_at");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  useEffect(() => setPage(1), [dq, flt, sort, dir]);

  const params = new URLSearchParams({ page: String(page), pageSize: "20", sort, dir });
  if (dq.trim()) params.set("q", dq.trim());
  Object.entries(flt).forEach(([k, v]) => v && params.set(k, v));
  const { data, loading, error, reload } = useFetch<any>(`/leads?${params}`);
  const hasFilters = !!dq || Object.values(flt).some(Boolean);
  const setF = (k: keyof typeof flt) => (e: React.ChangeEvent<HTMLSelectElement>) => setFlt({ ...flt, [k]: e.target.value });

  return (
    <>
      <PageHeader title="Leads" subtitle={isAdmin ? "Every enquiry, from first contact to client." : "Leads assigned to you."}
        actions={<button className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add lead</button>} />

      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <div className="relative sm:col-span-2 lg:col-span-4 xl:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
          <input className="input pl-9" placeholder="Search name, business, phone, email…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search leads" />
        </div>
        <select className="input" value={flt.status} onChange={setF("status")} aria-label="Filter by status"><option value="">All statuses</option>{LEAD_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</select>
        <select className="input" value={flt.source} onChange={setF("source")} aria-label="Filter by source"><option value="">All sources</option>{lookups.data?.sources.map((s: string) => <option key={s}>{s}</option>)}</select>
        <select className="input" value={flt.service_id} onChange={setF("service_id")} aria-label="Filter by service"><option value="">All services</option>{lookups.data?.services.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        {isAdmin && <select className="input" value={flt.assigned_to} onChange={setF("assigned_to")} aria-label="Filter by employee"><option value="">All employees</option><option value="none">Unassigned</option>{lookups.data?.employees.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
        <select className="input" value={flt.priority} onChange={setF("priority")} aria-label="Filter by priority"><option value="">All priorities</option>{PRIORITIES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</select>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-2 xl:col-span-1">
          <select className="input" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by">{SORTS.map(([v, l]) => <option key={v} value={v}>Sort: {l}</option>)}</select>
          <button className="btn-secondary px-2.5" onClick={() => setDir(dir === "asc" ? "desc" : "asc")} aria-label={dir === "asc" ? "Ascending" : "Descending"}>{dir === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}</button>
        </div>
      </div>

      <div className="card overflow-hidden">
        {error ? <div className="p-6"><ErrorState message={error} onRetry={reload} /></div> : loading && !data ? <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div> : data.leads.length === 0 ? (
          <EmptyState icon={<UserRound className="h-5 w-5" />} title={hasFilters ? "No leads match these filters" : "No leads yet"}
            hint={hasFilters ? "Try removing a filter or searching for something else." : "Add your first enquiry to start tracking it through to a client."}
            action={hasFilters ? <button className="btn-secondary" onClick={() => { setQ(""); setFlt({ status: "", source: "", service_id: "", assigned_to: "", priority: "" }); }}>Clear filters</button> : <button className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add lead</button>} />
        ) : (
          <>
            <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
              <table className="w-full min-w-[820px]">
                <thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr>
                  <th className="th">Lead</th><th className="th">Contact</th><th className="th">Service</th><th className="th">Budget</th><th className="th">Status</th><th className="th">Priority</th>{isAdmin && <th className="th">Assigned</th>}<th className="th">Next follow-up</th>
                </tr></thead>
                <tbody className="divide-y divide-surface-line dark:divide-night-line">
                  {data.leads.map((l: any) => (
                    <tr key={l.id} onClick={() => nav(`/leads/${l.id}`)} className="cursor-pointer hover:bg-surface-alt dark:hover:bg-night-700/60">
                      <td className="td"><p className="font-semibold">{l.name}</p><p className="muted text-xs">{l.business_name ?? "—"}</p></td>
                      <td className="td"><p>{l.phone ?? "—"}</p><p className="muted text-xs">{l.email ?? ""}</p></td>
                      <td className="td">{l.service_name ?? "—"}</td>
                      <td className="td">{inr(l.estimated_budget)}</td>
                      <td className="td"><Badge value={l.status} /></td>
                      <td className="td"><Badge value={l.priority} /></td>
                      {isAdmin && <td className="td">{l.assigned_name ?? <span className="muted">Unassigned</span>}</td>}
                      <td className="td">{fmtDate(l.next_followup_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
      {adding && <LeadForm onClose={() => setAdding(false)} onSaved={(l) => nav(`/leads/${l.id}`)} />}
    </>
  );
}
