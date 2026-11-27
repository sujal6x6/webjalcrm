import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Building2, Plus, Search } from "lucide-react";
import { useFetch } from "../lib/api";
import { useAuth } from "../lib/app";
import { fmtDate, inr } from "../lib/format";
import { Badge, EmptyState, ErrorState, PageHeader, Pagination, Spinner, Tabs, useDebounced } from "../components/ui";
import ClientForm from "../components/ClientForm";

export default function Clients() {
  const { isAdmin } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [status, setStatus] = useState("active");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  useEffect(() => setPage(1), [dq, status]);
  const params = new URLSearchParams({ page: String(page), pageSize: "20", status });
  if (dq.trim()) params.set("q", dq.trim());
  const { data, loading, error, reload } = useFetch<any>(`/clients?${params}`);

  return (
    <>
      <PageHeader title="Clients" subtitle={isAdmin ? "Everyone you’re doing business with." : "Clients you work with."}
        actions={isAdmin ? <button className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add client</button> : undefined} />
      <Tabs value={status} onChange={setStatus} tabs={[{ id: "active", label: "Active" }, { id: "inactive", label: "Inactive" }, { id: "archived", label: "Archived" }, { id: "all", label: "All" }]} />
      <div className="card mb-4 p-3">
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
          <input className="input pl-9" placeholder="Search name, business, contact, phone, email…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients" /></div>
      </div>
      <div className="card overflow-hidden">
        {error ? <div className="p-6"><ErrorState message={error} onRetry={reload} /></div> : loading && !data ? <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div> : data.clients.length === 0 ? (
          <EmptyState icon={<Building2 className="h-5 w-5" />} title={dq ? "No clients match your search" : "No clients here yet"}
            hint={isAdmin ? "Convert a lead, or add a client directly." : "Clients appear here once you’re assigned to their projects or convert your leads."}
            action={isAdmin && !dq ? <button className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add client</button> : undefined} />
        ) : (
          <>
            <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
              <table className="w-full min-w-[760px]">
                <thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr>
                  <th className="th">Client</th><th className="th">Contact</th><th className="th">City</th><th className="th">Status</th><th className="th">Open projects</th>{isAdmin && <th className="th text-right">Outstanding</th>}<th className="th">Added</th>
                </tr></thead>
                <tbody className="divide-y divide-surface-line dark:divide-night-line">
                  {data.clients.map((c: any) => (
                    <tr key={c.id} onClick={() => nav(`/clients/${c.id}`)} className="cursor-pointer hover:bg-surface-alt dark:hover:bg-night-700/60">
                      <td className="td"><p className="font-semibold">{c.name}</p><p className="muted text-xs">{c.business_name ?? "—"}</p></td>
                      <td className="td"><p>{c.contact_person ?? "—"}</p><p className="muted text-xs">{c.phone ?? c.email ?? ""}</p></td>
                      <td className="td">{c.city ?? "—"}</td>
                      <td className="td"><Badge value={c.status} /></td>
                      <td className="td">{c.open_projects}</td>
                      {isAdmin && <td className={`td text-right font-semibold ${c.outstanding > 0 ? "text-red-600" : ""}`}>{inr(c.outstanding)}</td>}
                      <td className="td">{fmtDate(c.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
      {adding && <ClientForm onClose={() => setAdding(false)} onSaved={(c) => nav(`/clients/${c.id}`)} />}
    </>
  );
}
