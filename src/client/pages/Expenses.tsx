import { useEffect, useState, type FormEvent } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Pencil, Plus, Search, Trash2, TrendingDown } from "lucide-react";
import { del, post, put, useFetch } from "../lib/api";
import { useToast } from "../lib/app";
import { METHODS, fmtDate, inr, inrCompact, monthLabel, todayStr, toPaise, toRupees } from "../lib/format";
import { ConfirmDialog, EmptyState, ErrorState, Modal, PageHeader, PageLoader, Pagination, SelectInput, Spinner, TextArea, TextInput, useDebounced } from "../components/ui";
import Documents from "../components/Documents";

function ExpenseModal({ expense, onClose, onSaved }: { expense?: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const cats = useFetch<any>("/expenses/categories");
  const [f, setF] = useState({ name: expense?.name ?? "", category: expense?.category ?? "", amount: toRupees(expense?.amount), expense_date: expense?.expense_date ?? todayStr(), payment_method: expense?.payment_method ?? "", vendor: expense?.vendor ?? "", notes: expense?.notes ?? "" });
  const [saved, setSaved] = useState<any>(expense ?? null);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  const loadReceipts = async (id: number) => { try { const r = await fetch(`/api/expenses/${id}/receipts`, { credentials: "same-origin" }); if (r.ok) setReceipts(((await r.json()) as any).documents); } catch { /* ignore */ } };
  useEffect(() => { if (expense) loadReceipts(expense.id); }, []); // eslint-disable-line
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const amount = toPaise(f.amount);
    if (!amount) { toast.err(new Error("Enter an amount above zero")); return; }
    setBusy(true);
    const body = { ...f, amount, payment_method: f.payment_method || null };
    try {
      const r = saved ? await put(`/expenses/${saved.id}`, body) : await post("/expenses", body);
      toast.ok(saved ? "Expense updated" : "Expense added"); onSaved();
      if (saved) onClose(); else { setSaved(r.expense); }
    } catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={saved && !expense ? "Add the receipt (optional)" : expense ? "Edit expense" : "Add expense"} onClose={onClose} footer={saved && !expense ? <button className="btn-primary" onClick={onClose}>Done</button> : <><button className="btn-secondary" onClick={onClose}>Cancel</button><button form="exp-form" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}{expense ? "Save changes" : "Add expense"}</button></>}>
      {!(saved && !expense) && (
        <form id="exp-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <TextInput className="sm:col-span-2" label="Expense name *" value={f.name} onChange={set("name")} required maxLength={150} />
          <div><TextInput label="Category *" list="exp-cats" value={f.category} onChange={set("category")} required maxLength={60} /><datalist id="exp-cats">{cats.data?.categories.map((c: string) => <option key={c} value={c} />)}</datalist></div>
          <TextInput label="Amount (₹) *" inputMode="decimal" value={f.amount} onChange={set("amount")} required />
          <TextInput label="Date *" type="date" value={f.expense_date} onChange={set("expense_date")} max={todayStr()} required />
          <SelectInput label="Payment method" value={f.payment_method} onChange={set("payment_method")}><option value="">Not specified</option>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectInput>
          <TextInput className="sm:col-span-2" label="Vendor" value={f.vendor} onChange={set("vendor")} maxLength={120} />
          <TextArea className="sm:col-span-2" label="Notes" value={f.notes} onChange={set("notes")} maxLength={1000} />
        </form>
      )}
      {saved && <div className={expense ? "mt-4" : ""}><Documents entityType="expense" entityId={saved.id} documents={receipts} canUpload canDelete={() => true} onChange={() => loadReceipts(saved.id)} /></div>}
    </Modal>
  );
}

export default function Expenses() {
  const toast = useToast();
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [period, setPeriod] = useState<"this_month" | "this_year" | "all_time">("this_month");
  const summary = useFetch<any>(`/expenses/summary?year=${year}`);
  const cats = useFetch<any>("/expenses/categories");
  const [q, setQ] = useState(""); const dq = useDebounced(q);
  const [f, setF] = useState({ category: "", from: "", to: "" }); const [page, setPage] = useState(1);
  const [modal, setModal] = useState<any | "new" | null>(null); const [deleting, setDeleting] = useState<any>(null);
  useEffect(() => setPage(1), [dq, f]);
  const p = new URLSearchParams({ page: String(page), pageSize: "20" }); if (dq.trim()) p.set("q", dq.trim()); if (f.category) p.set("category", f.category); if (f.from) p.set("from", f.from); if (f.to) p.set("to", f.to);
  const list = useFetch<any>(`/expenses?${p}`);
  const reload = () => { list.reload(); summary.reload(); cats.reload(); };
  const S = summary.data; const P = S?.[period];
  if (summary.loading && !S) return <PageLoader />;
  if (summary.error || !S) return <ErrorState message={summary.error ?? "No data"} onRetry={summary.reload} />;
  const tip = { contentStyle: { borderRadius: 10, border: "1px solid #e7e4f0", fontSize: 12 } };
  const maxCat = Math.max(1, ...S.by_category.map((c: any) => c.amount));
  const cards: [string, number, string][] = [["Revenue (invoiced)", P.revenue, "Issued invoices, excluding GST, net of credit/debit notes"], ["Cash received", P.cash_received, "Payments actually received, including GST"], ["Expenses", P.expenses, "Money spent"], ["Estimated profit", P.estimated_profit, "Revenue − expenses"]];
  return (
    <>
      <PageHeader title="Expenses & profit" subtitle="What you spend, and how it compares with what you invoice and collect." actions={<button className="btn-primary" onClick={() => setModal("new")}><Plus className="h-4 w-4" />Add expense</button>} />
      <div className="mb-3 flex gap-1" role="tablist" aria-label="Period">{([["this_month", "This month"], ["this_year", "This year"], ["all_time", "All time"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={period === k} onClick={() => setPeriod(k)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${period === k ? "bg-brand-600 text-white" : "muted hover:bg-white dark:hover:bg-night-700"}`}>{l}</button>)}</div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{cards.map(([l, v, h]) => <div key={l} className="card p-4"><p className="muted text-xs font-semibold">{l}</p><p className={`text-xl font-extrabold ${l === "Estimated profit" && v < 0 ? "text-red-600" : ""}`}>{inr(v)}</p><p className="muted text-xs">{h}</p></div>)}</div>
      <p className="muted mt-2 text-xs">Revenue, cash received and profit are different numbers: cash includes GST you owe the government and excludes unpaid invoices. Estimated profit doesn't account for GST input credit or tax. Cash after expenses this period: <b>{inr(P.cash_after_expenses)}</b>.</p>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <section className="card p-5 lg:col-span-2"><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-bold">Monthly — {year}</h2>
          <select className="input w-auto py-1" value={year} onChange={(e) => setYear(e.target.value)} aria-label="Year">{Array.from({ length: 5 }, (_, i) => String(new Date().getFullYear() - i)).map((y) => <option key={y}>{y}</option>)}</select></div>
          <div className="h-60"><ResponsiveContainer><BarChart data={S.monthly} margin={{ left: -8, right: 4 }}><CartesianGrid vertical={false} stroke="#8b86a366" strokeDasharray="3 3" /><XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} /><YAxis tickFormatter={inrCompact} tick={{ fontSize: 11, fill: "#8b86a3" }} axisLine={false} tickLine={false} width={56} />
            <Tooltip {...tip} formatter={(v: number, n: string) => [inr(v), n]} labelFormatter={monthLabel} /><Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="revenue" name="Revenue" fill="#7229e0" radius={[4, 4, 0, 0]} maxBarSize={18} /><Bar dataKey="expenses" name="Expenses" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={18} /></BarChart></ResponsiveContainer></div></section>
        <section className="card p-5"><h2 className="mb-3 text-sm font-bold">By category — {year}</h2>
          {S.by_category.length === 0 ? <p className="muted text-sm">No expenses recorded for {year}.</p> : <ul className="space-y-3">{S.by_category.map((c: any) => <li key={c.category}><div className="mb-1 flex justify-between text-sm"><span className="truncate pr-2">{c.category}</span><span className="font-bold">{inr(c.amount)}</span></div><div className="h-1.5 rounded-full bg-surface-alt dark:bg-night-700"><div className="h-1.5 rounded-full bg-amber-500" style={{ width: `${(c.amount / maxCat) * 100}%` }} /></div></li>)}</ul>}</section>
      </div>

      <div className="card mb-4 mt-5 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" /><input className="input pl-9" placeholder="Search name, vendor, category…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search expenses" /></div>
        <select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="Category"><option value="">All categories</option>{cats.data?.categories.map((c: string) => <option key={c}>{c}</option>)}</select>
        <input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="From date" /><input className="input" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="To date" />
      </div>
      <div className="card overflow-hidden">
        {list.error ? <div className="p-6"><ErrorState message={list.error} onRetry={list.reload} /></div> : !list.data ? <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div> : list.data.expenses.length === 0 ? <EmptyState icon={<TrendingDown className="h-5 w-5" />} title="No expenses found" hint="Add the first expense to start tracking spend." action={<button className="btn-primary" onClick={() => setModal("new")}><Plus className="h-4 w-4" />Add expense</button>} /> : (
          <>
            <div className="flex items-center justify-between border-b border-surface-line px-4 py-2.5 text-sm dark:border-night-line"><span className="muted">{list.data.total} expense{list.data.total === 1 ? "" : "s"}</span><span className="font-bold">Total: {inr(list.data.sum)}</span></div>
            <div className={`overflow-x-auto ${list.loading ? "opacity-60" : ""}`}><table className="w-full min-w-[760px]"><thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th">Date</th><th className="th">Expense</th><th className="th">Category</th><th className="th">Vendor</th><th className="th">Method</th><th className="th text-right">Amount</th><th className="th" /></tr></thead>
              <tbody className="divide-y divide-surface-line dark:divide-night-line">{list.data.expenses.map((x: any) => (
                <tr key={x.id}><td className="td">{fmtDate(x.expense_date)}</td><td className="td font-semibold">{x.name}{x.receipt_count > 0 && <span className="muted ml-2 text-xs font-normal">📎 {x.receipt_count}</span>}</td><td className="td">{x.category}</td><td className="td">{x.vendor ?? "—"}</td><td className="td">{x.payment_method ? METHODS[x.payment_method] : "—"}</td><td className="td text-right font-semibold">{inr(x.amount)}</td>
                  <td className="td"><div className="flex justify-end gap-1"><button className="btn-ghost p-1.5" onClick={() => setModal(x)} aria-label={`Edit ${x.name}`}><Pencil className="h-4 w-4" /></button><button className="btn-ghost p-1.5 text-red-600 dark:text-red-400" onClick={() => setDeleting(x)} aria-label={`Delete ${x.name}`}><Trash2 className="h-4 w-4" /></button></div></td></tr>))}</tbody></table></div>
            <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
          </>
        )}
      </div>
      {modal && <ExpenseModal expense={modal === "new" ? undefined : modal} onClose={() => setModal(null)} onSaved={reload} />}
      {deleting && <ConfirmDialog danger title="Delete this expense?" confirmLabel="Delete expense" message={<>“{deleting.name}” ({inr(deleting.amount)}) and its receipts will be permanently deleted. This is recorded in the audit log.</>} onClose={() => setDeleting(null)}
        onConfirm={async () => { try { await del(`/expenses/${deleting.id}`); toast.ok("Expense deleted"); setDeleting(null); reload(); } catch (x) { toast.err(x); setDeleting(null); } }} />}
    </>
  );
}
