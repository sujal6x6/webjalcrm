import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FolderKanban, Plus, Search } from "lucide-react";
import { useFetch } from "../lib/api";
import { useAuth } from "../lib/app";
import { PROJECT_STATUSES, fmtDate, inr, titleCase, todayStr } from "../lib/format";
import { Badge, EmptyState, ErrorState, PageHeader, Pagination, Spinner, useDebounced } from "../components/ui";
import ProjectForm from "../components/ProjectForm";

export const Progress = ({ value }: { value: number }) => (
  <div className="flex items-center gap-2" aria-label={`${value}% complete`}><div className="h-1.5 w-20 rounded-full bg-surface-alt dark:bg-night-700"><div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${value}%` }} /></div><span className="muted text-xs font-semibold">{value}%</span></div>
);

export default function Projects() {
  const { isAdmin } = useAuth();
  const nav = useNavigate();
  const lookups = useFetch<any>("/lookups");
  const [q, setQ] = useState(""); const dq = useDebounced(q);
  const [flt, setFlt] = useState({ status: "active", payment_status: "", assigned_to: "" });
  const [sort, setSort] = useState("created_at"); const [page, setPage] = useState(1); const [adding, setAdding] = useState(false);
  useEffect(() => setPage(1), [dq, flt, sort]);
  const params = new URLSearchParams({ page: String(page), pageSize: "20", sort, dir: sort === "deadline" || sort === "name" ? "asc" : "desc" });
  if (dq.trim()) params.set("q", dq.trim());
  Object.entries(flt).forEach(([k, v]) => v && params.set(k, v));
  const { data, loading, error, reload } = useFetch<any>(`/projects?${params}`);
  const today = todayStr();
  const setF = (k: keyof typeof flt) => (e: React.ChangeEvent<HTMLSelectElement>) => setFlt({ ...flt, [k]: e.target.value });
  return (
    <>
      <PageHeader title="Projects" subtitle={isAdmin ? "Everything in delivery, with owners and deadlines." : "Projects assigned to you."}
        actions={isAdmin ? <button className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New project</button> : undefined} />
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative sm:col-span-2 lg:col-span-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
          <input className="input pl-9" placeholder="Search project or client…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search projects" /></div>
        <select className="input" value={flt.status} onChange={setF("status")} aria-label="Filter by status"><option value="active">Active (not done or on hold)</option><option value="">All statuses</option>{PROJECT_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</select>
        {isAdmin && <select className="input" value={flt.payment_status} onChange={setF("payment_status")} aria-label="Filter by payment"><option value="">All payments</option><option value="unpaid">Unpaid</option><option value="partial">Partially paid</option><option value="paid">Paid</option></select>}
        {isAdmin && <select className="input" value={flt.assigned_to} onChange={setF("assigned_to")} aria-label="Filter by employee"><option value="">All employees</option><option value="none">Unassigned</option>{lookups.data?.employees.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
        <select className="input" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by"><option value="created_at">Sort: Newest</option><option value="deadline">Sort: Deadline</option><option value="name">Sort: Name</option>{isAdmin && <option value="value">Sort: Value</option>}<option value="status">Sort: Status</option></select>
      </div>
      <div className="card overflow-hidden">
        {error ? <div className="p-6"><ErrorState message={error} onRetry={reload} /></div> : loading && !data ? <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div> : data.projects.length === 0 ? (
          <EmptyState icon={<FolderKanban className="h-5 w-5" />} title="No projects found" hint={isAdmin ? "Create a project for a client to track tasks, files and deadlines." : "Projects appear here once an admin assigns them to you."} action={isAdmin ? <button className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New project</button> : undefined} />
        ) : (
          <>
            <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}><table className="w-full min-w-[900px]">
              <thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th">Project</th><th className="th">Service</th><th className="th">Status</th><th className="th">Progress</th><th className="th">Deadline</th><th className="th">Assigned</th>{isAdmin && <th className="th text-right">Value</th>}{isAdmin && <th className="th">Payment</th>}</tr></thead>
              <tbody className="divide-y divide-surface-line dark:divide-night-line">{data.projects.map((p: any) => (
                <tr key={p.id} onClick={() => nav(`/projects/${p.id}`)} className="cursor-pointer hover:bg-surface-alt dark:hover:bg-night-700/60">
                  <td className="td"><p className="font-semibold">{p.name}</p><p className="muted text-xs">{p.client_name}</p></td>
                  <td className="td">{p.service_name ?? "—"}</td><td className="td"><Badge value={p.status} /></td>
                  <td className="td"><Progress value={p.progress} /><p className="muted text-xs">{p.task_total ? `${p.task_done}/${p.task_total} tasks` : "No tasks"}</p></td>
                  <td className={`td ${p.expected_completion_date && p.expected_completion_date < today && p.status !== "completed" ? "font-semibold text-red-600" : ""}`}>{fmtDate(p.expected_completion_date)}</td>
                  <td className="td">{p.assigned_name ?? <span className="muted">Unassigned</span>}</td>
                  {isAdmin && <td className="td text-right">{inr(p.project_value)}</td>}{isAdmin && <td className="td"><Badge value={p.payment_status} /></td>}
                </tr>))}</tbody></table></div>
            <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
      {adding && <ProjectForm onClose={() => setAdding(false)} onSaved={(p) => nav(`/projects/${p.id}`)} />}
    </>
  );
}
