import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FileText, Plus, Receipt, Search } from "lucide-react";
import { useFetch } from "../lib/api";
import { fmtDate, inr, titleCase } from "../lib/format";
import { Badge, EmptyState, ErrorState, PageHeader, Pagination, Spinner, Tabs, useDebounced } from "../components/ui";

type Tab = "tax" | "proforma" | "notes";

export default function Invoices() {
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>("tax");
  const [q, setQ] = useState(""); const dq = useDebounced(q);
  const [status, setStatus] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [tab, dq, status, from, to]);
  useEffect(() => { setStatus(""); }, [tab]);
  const summary = useFetch<any>("/tax-invoices/summary");
  const p = new URLSearchParams({ page: String(page), pageSize: "20" });
  if (dq.trim()) p.set("q", dq.trim()); if (from) p.set("from", from); if (to) p.set("to", to);
  if (status === "overdue") p.set("overdue", "1"); else if (["unpaid", "partial", "paid"].includes(status)) p.set("payment_status", status); else if (status) p.set("status", status);
  const list = useFetch<any>(tab === "tax" ? `/tax-invoices?${p}` : tab === "proforma" ? `/proforma?${p}` : "/tax-invoices/notes");
  const s = summary.data;
  const rows: any[] = tab === "notes" ? list.data?.notes ?? [] : list.data?.invoices ?? [];

  return (
    <>
      <PageHeader title="Invoices" subtitle="Proforma invoices, GST tax invoices, and the credit and debit notes that correct them."
        actions={<><Link to="/invoices/proforma/new" className="btn-secondary"><Plus className="h-4 w-4" />Proforma invoice</Link><Link to="/invoices/tax/new" className="btn-primary"><Plus className="h-4 w-4" />Tax invoice</Link></>} />
      <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[["Revenue this month", inr(s?.revenue_month ?? 0), "Issued, excl. GST, net of notes"], ["Outstanding", inr(s?.outstanding ?? 0), `${s?.issued ?? 0} issued invoices`], ["Overdue", inr(s?.overdue ?? 0), `${s?.overdue_count ?? 0} past due date`], ["Drafts", String(s?.drafts ?? 0), "Not yet issued"]].map(([l, v, h]) => (
          <div key={l} className="card p-4"><p className="muted text-xs font-semibold">{l}</p><p className={`text-xl font-extrabold ${l === "Overdue" && s?.overdue ? "text-red-600" : ""}`}>{v}</p><p className="muted text-xs">{h}</p></div>
        ))}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "tax", label: "Tax invoices" }, { id: "proforma", label: "Proforma" }, { id: "notes", label: "Credit & debit notes" }]} />
      {tab !== "notes" && (
        <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" /><input className="input pl-9" placeholder="Search number or client…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search invoices" /></div>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            <option value="">All statuses</option>
            {tab === "tax" ? <><option value="draft">Draft</option><option value="unpaid">Unpaid</option><option value="partial">Partially paid</option><option value="paid">Paid</option><option value="overdue">Overdue</option><option value="cancelled">Cancelled</option></>
              : <><option value="draft">Draft</option><option value="sent">Sent</option><option value="accepted">Accepted</option><option value="expired">Expired</option><option value="converted">Converted</option><option value="cancelled">Cancelled</option></>}
          </select>
          <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" /><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        </div>
      )}
      <div className="card overflow-hidden">
        {list.error ? <div className="p-6"><ErrorState message={list.error} onRetry={list.reload} /></div> : list.loading && !list.data ? <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div> : rows.length === 0 ? (
          <EmptyState icon={tab === "tax" ? <Receipt className="h-5 w-5" /> : <FileText className="h-5 w-5" />} title={tab === "notes" ? "No credit or debit notes" : "No invoices found"} hint={tab === "notes" ? "Raise one from an issued tax invoice to correct or adjust it." : "Create one, or change the filters."}
            action={tab === "notes" ? undefined : <Link to={`/invoices/${tab}/new`} className="btn-primary"><Plus className="h-4 w-4" />New {tab === "tax" ? "tax" : "proforma"} invoice</Link>} />
        ) : (
          <>
            <div className={`overflow-x-auto ${list.loading ? "opacity-60" : ""}`}><table className="w-full min-w-[760px]">
              <thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr>
                <th className="th">{tab === "notes" ? "Note" : "Number"}</th><th className="th">Client</th><th className="th">Date</th>
                {tab === "tax" && <th className="th">Due</th>}{tab === "proforma" && <th className="th">Valid until</th>}{tab === "notes" && <th className="th">Against invoice</th>}
                <th className="th text-right">Total</th>{tab === "tax" && <th className="th text-right">Balance</th>}{tab !== "notes" && <th className="th">Status</th>}</tr></thead>
              <tbody className="divide-y divide-surface-line dark:divide-night-line">
                {rows.map((r) => (
                  <tr key={`${tab}${r.id}`} onClick={() => nav(tab === "notes" ? `/invoices/tax/${r.invoice_id}` : `/invoices/${tab}/${r.id}`)} className="cursor-pointer hover:bg-surface-alt dark:hover:bg-night-700/60">
                    <td className="td font-semibold">{tab === "notes" ? <>{r.note_number}<p className="muted text-xs font-normal">{titleCase(r.note_type)} note</p></> : r.status === "draft" && tab === "tax" ? <span className="muted">Draft #{r.id}</span> : r.invoice_number}</td>
                    <td className="td">{r.client_name}<p className="muted text-xs">{r.client_business ?? ""}</p></td>
                    <td className="td">{fmtDate(tab === "tax" ? r.invoice_date : tab === "proforma" ? r.issue_date : r.note_date)}</td>
                    {tab === "tax" && <td className={`td ${r.is_overdue ? "font-semibold text-red-600" : ""}`}>{fmtDate(r.due_date)}</td>}
                    {tab === "proforma" && <td className="td">{fmtDate(r.valid_until)}</td>}{tab === "notes" && <td className="td">{r.invoice_number}</td>}
                    <td className="td text-right">{inr(r.grand_total)}</td>
                    {tab === "tax" && <td className="td text-right font-semibold">{r.status === "issued" ? inr(r.balance) : "—"}</td>}
                    {tab !== "notes" && <td className="td">{tab === "tax" ? <Badge value={r.status === "issued" ? (r.is_overdue ? "overdue" : r.payment_status) : r.status} /> : <Badge value={r.display_status} />}</td>}
                  </tr>))}
              </tbody></table></div>
            {tab !== "notes" && <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
          </>
        )}
      </div>
    </>
  );
}
