import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Search, Wallet } from "lucide-react";
import { useFetch } from "../lib/api";
import { METHODS, fmtDate, inr } from "../lib/format";
import { Badge, EmptyState, ErrorState, Modal, PageHeader, Pagination, SelectInput, Spinner, Tabs, useDebounced } from "../components/ui";
import PaymentModal, { type PayTarget } from "../components/PaymentModal";

function PickInvoice({ onClose, onPick }: { onClose: () => void; onPick: (t: PayTarget) => void }) {
  const { data, loading } = useFetch<any>("/tax-invoices?has_balance=1&pageSize=100");
  const [id, setId] = useState("");
  const inv = data?.invoices.find((i: any) => String(i.id) === id);
  return (
    <Modal title="Record a payment" onClose={onClose} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={!inv} onClick={() => inv && onPick({ kind: "tax", id: inv.id, label: inv.invoice_number, client: inv.client_name, max: inv.balance, invoiceDate: inv.invoice_date })}>Continue</button></>}>
      {loading ? <div className="flex justify-center p-6 text-brand-600"><Spinner /></div> : data?.invoices.length === 0 ? <p className="muted text-sm">No invoices have an outstanding balance. Issue an invoice first, or record an advance from a proforma invoice.</p> : (
        <SelectInput label="Which invoice was paid?" value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Select an invoice with a balance…</option>{data?.invoices.map((i: any) => <option key={i.id} value={i.id}>{i.invoice_number} — {i.client_name} — {inr(i.balance)} due</option>)}
        </SelectInput>
      )}
    </Modal>
  );
}

export default function Payments() {
  const [tab, setTab] = useState<"payments" | "outstanding">("payments");
  const [q, setQ] = useState(""); const dq = useDebounced(q);
  const [f, setF] = useState({ method: "", status: "recorded", from: "", to: "" }); const [page, setPage] = useState(1);
  const [step, setStep] = useState<"pick" | PayTarget | null>(null);
  useEffect(() => setPage(1), [dq, f]);
  const p = new URLSearchParams({ page: String(page), pageSize: "25", status: f.status }); if (dq.trim()) p.set("q", dq.trim()); if (f.method) p.set("method", f.method); if (f.from) p.set("from", f.from); if (f.to) p.set("to", f.to);
  const pays = useFetch<any>(tab === "payments" ? `/payments?${p}` : null);
  const out = useFetch<any>(tab === "outstanding" ? "/payments/outstanding" : null);
  const reload = () => { pays.reload(); out.reload(); };
  return (
    <>
      <PageHeader title="Payments" subtitle="Every rupee received, against the invoice it settles." actions={<button className="btn-primary" onClick={() => setStep("pick")}><Plus className="h-4 w-4" />Record payment</button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "payments", label: "Payment history" }, { id: "outstanding", label: "Outstanding balances" }]} />
      {tab === "payments" && (
        <>
          <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" /><input className="input pl-9" placeholder="Search client, invoice, reference…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search payments" /></div>
            <select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} aria-label="Method"><option value="">All methods</option>{(["upi", "bank_transfer", "cash", "other"] as const).map((m) => <option key={m} value={m}>{METHODS[m]}</option>)}</select>
            <input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="From date" /><input className="input" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="To date" />
          </div>
          <div className="card overflow-hidden">
            {pays.error ? <div className="p-6"><ErrorState message={pays.error} onRetry={pays.reload} /></div> : pays.loading && !pays.data ? <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div> : pays.data.payments.length === 0 ? <EmptyState icon={<Wallet className="h-5 w-5" />} title="No payments found" hint="Payments you record will be listed here." /> : (
              <>
                <div className="flex items-center justify-between border-b border-surface-line px-4 py-2.5 text-sm dark:border-night-line"><span className="muted">{pays.data.total} payment{pays.data.total === 1 ? "" : "s"}</span><span className="font-bold">Total received: {inr(pays.data.sum_recorded)}</span></div>
                <div className={`overflow-x-auto ${pays.loading ? "opacity-60" : ""}`}><table className="w-full min-w-[760px]"><thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th">Date</th><th className="th">Client</th><th className="th">Against</th><th className="th">Method</th><th className="th">Reference</th><th className="th text-right">Amount</th><th className="th">Status</th></tr></thead>
                  <tbody className="divide-y divide-surface-line dark:divide-night-line">{pays.data.payments.map((x: any) => (
                    <tr key={x.id} className={x.status === "void" ? "opacity-50" : ""}><td className="td">{fmtDate(x.payment_date)}</td><td className="td"><Link className="font-semibold text-brand-600 hover:underline" to={`/clients/${x.client_id}`}>{x.client_name}</Link></td>
                      <td className="td">{x.tax_invoice_id ? <Link className="text-brand-600 hover:underline" to={`/invoices/tax/${x.tax_invoice_id}`}>{x.invoice_number}</Link> : x.proforma_number ? <Link className="text-brand-600 hover:underline" to={`/invoices/proforma/${x.proforma_invoice_id}`}>{x.proforma_number} (advance)</Link> : "—"}</td>
                      <td className="td">{METHODS[x.method]}</td><td className="td">{x.transaction_id ?? "—"}</td><td className="td text-right font-semibold">{inr(x.amount)}</td><td className="td"><Badge value={x.status === "void" ? "cancelled" : "paid"} label={x.status === "void" ? "Voided" : "Recorded"} /></td></tr>))}</tbody></table></div>
                <Pagination page={pays.data.page} pageSize={pays.data.pageSize} total={pays.data.total} onPage={setPage} />
              </>
            )}
          </div>
        </>
      )}
      {tab === "outstanding" && (
        <div className="card overflow-hidden">
          {out.error ? <div className="p-6"><ErrorState message={out.error} onRetry={out.reload} /></div> : !out.data ? <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div> : out.data.clients.length === 0 ? <EmptyState icon={<Wallet className="h-5 w-5" />} title="Nothing outstanding" hint="Every issued invoice is fully paid." /> : (
            <>
              <div className="flex items-center justify-between border-b border-surface-line px-4 py-2.5 text-sm dark:border-night-line"><span className="muted">{out.data.clients.length} client{out.data.clients.length === 1 ? "" : "s"} owe money</span><span className="font-bold">Total outstanding: {inr(out.data.total_outstanding)}</span></div>
              <div className="overflow-x-auto"><table className="w-full min-w-[640px]"><thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th">Client</th><th className="th text-right">Unpaid invoices</th><th className="th text-right">Overdue</th><th className="th text-right">Balance</th><th className="th">Oldest due date</th></tr></thead>
                <tbody className="divide-y divide-surface-line dark:divide-night-line">{out.data.clients.map((c: any) => (
                  <tr key={c.client_id}><td className="td"><Link className="font-semibold text-brand-600 hover:underline" to={`/clients/${c.client_id}`}>{c.client_name}</Link><p className="muted text-xs">{c.business_name ?? ""}</p></td><td className="td text-right">{c.invoices}</td>
                    <td className={`td text-right ${c.overdue ? "font-semibold text-red-600" : ""}`}>{c.overdue ? inr(c.overdue) : "—"}</td><td className="td text-right font-bold">{inr(c.balance)}</td><td className="td">{fmtDate(c.oldest_due)}</td></tr>))}</tbody></table></div>
            </>
          )}
        </div>
      )}
      {step === "pick" && <PickInvoice onClose={() => setStep(null)} onPick={setStep} />}
      {step && step !== "pick" && <PaymentModal target={step} onClose={() => setStep(null)} onSaved={reload} />}
    </>
  );
}
