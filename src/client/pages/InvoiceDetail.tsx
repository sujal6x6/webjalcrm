import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Ban, Download, Eye, FilePlus2, FileText, Lock, Mail, MessageCircle, Pencil, Plus, Printer, ReceiptText, Send, Trash2, Wallet } from "lucide-react";
import { del, post, useFetch } from "../lib/api";
import { useToast } from "../lib/app";
import { METHODS, fmtDate, fmtDateTime, inr, titleCase, toPaise, toRupees, todayStr } from "../lib/format";
import { calcLine, sumTotals } from "../../worker/lib/gst";
import { Badge, ConfirmDialog, EmptyState, ErrorState, Modal, PageLoader, SelectInput, Spinner, TextArea, TextInput } from "../components/ui";
import { PdfPreviewModal, whatsappLink } from "../components/PdfPreview";
import PaymentModal, { type PayTarget } from "../components/PaymentModal";

function ItemsTable({ items, supply }: { items: any[]; supply: string }) {
  return (
    <div className="overflow-x-auto"><table className="w-full min-w-[640px]">
      <thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th w-8">#</th><th className="th">Description</th><th className="th text-right">Qty</th><th className="th text-right">Rate</th><th className="th text-right">Disc.</th><th className="th text-right">Taxable</th><th className="th text-right">GST</th><th className="th text-right">Amount</th></tr></thead>
      <tbody className="divide-y divide-surface-line dark:divide-night-line">{items.map((it, i) => {
        const tax = it.tax_amount ?? it.cgst + it.sgst + it.igst;
        return <tr key={it.id}><td className="td">{i + 1}</td><td className="td"><p className="font-semibold">{it.description}</p><p className="muted text-xs">SAC {it.sac_code ?? "—"}{it.tax_treatment !== "taxable" ? ` · ${titleCase(it.tax_treatment)}` : ""}</p></td>
          <td className="td text-right">{it.quantity}</td><td className="td text-right">{inr(it.unit_price)}</td><td className="td text-right">{it.discount ? inr(it.discount) : "—"}</td><td className="td text-right">{inr(it.taxable_value)}</td>
          <td className="td text-right">{inr(tax)}<p className="muted text-xs">{it.tax_treatment === "taxable" ? `${it.tax_rate}%` : "0%"}{supply === "intra" && tax ? " CGST+SGST" : tax ? " IGST" : ""}</p></td><td className="td text-right font-semibold">{inr(it.line_total)}</td></tr>;
      })}</tbody></table></div>
  );
}

function Totals({ inv, supply }: { inv: any; supply: string }) {
  const rows: [string, number, boolean?][] = [["Subtotal", inv.subtotal]];
  if (inv.discount_total) rows.push(["Discount", -inv.discount_total]);
  rows.push(["Taxable value", inv.taxable_total]);
  if (supply === "intra") rows.push(["CGST", inv.cgst_total], ["SGST", inv.sgst_total]); else rows.push(["IGST", inv.igst_total]);
  if (inv.round_off) rows.push(["Round off", inv.round_off]);
  return (
    <dl className="ml-auto w-full max-w-xs space-y-1.5 p-4 text-sm">
      {rows.map(([k, v]) => <div key={k} className="flex justify-between"><dt className="muted">{k}</dt><dd>{inr(v)}</dd></div>)}
      <div className="flex justify-between border-t border-surface-line pt-2 text-base font-extrabold dark:border-night-line"><dt>Grand total</dt><dd>{inr(inv.grand_total)}</dd></div>
    </dl>
  );
}

const Head = ({ title, children }: { title: string; children?: ReactNode }) => <div className="flex items-center justify-between border-b border-surface-line px-5 py-3 dark:border-night-line"><h2 className="text-sm font-bold">{title}</h2>{children}</div>;

function EmailModal({ url, defaultTo, onClose }: { url: string; defaultTo: string; onClose: () => void }) {
  const toast = useToast();
  const [to, setTo] = useState(defaultTo); const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <Modal title="Email this document" onClose={onClose} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={busy || !to} onClick={async () => { setBusy(true); try { await post(url, { to, message }); toast.ok("Email sent"); onClose(); } catch (x) { toast.err(x); } finally { setBusy(false); } }}>{busy && <Spinner className="h-4 w-4" />}Send with PDF attached</button></>}>
      <div className="space-y-3"><TextInput label="To" type="email" value={to} onChange={(e) => setTo(e.target.value)} required /><TextArea label="Message (optional)" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} /></div>
    </Modal>
  );
}

function ReasonModal({ title, label, confirm, danger, onClose, onSubmit }: { title: string; label: string; confirm: string; danger?: boolean; onClose: () => void; onSubmit: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn-secondary" onClick={onClose}>Back</button>
      <button className={danger ? "btn-danger" : "btn-primary"} disabled={busy || reason.trim().length < 5} onClick={async () => { setBusy(true); try { await onSubmit(reason.trim()); } finally { setBusy(false); } }}>{busy && <Spinner className="h-4 w-4" />}{confirm}</button></>}>
      <TextArea label={label} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="At least 5 characters" />
    </Modal>
  );
}

// ───────────── Credit / debit note ─────────────
function NoteModal({ invoice, items, type, onClose, onSaved }: { invoice: any; items: any[]; type: "credit" | "debit"; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState(""); const [date, setDate] = useState(todayStr()); const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState(items.map((it) => ({ description: type === "credit" ? `Credit: ${it.description}` : it.description, sac_code: it.sac_code ?? "", quantity: String(it.quantity), unit_price: toRupees(it.unit_price - Math.round(it.discount / it.quantity)), tax_rate: String(it.tax_rate), tax_treatment: it.tax_treatment, keep: type === "credit" })));
  const parsed = lines.filter((l) => l.keep).map((l) => { const p = toPaise(l.unit_price), q = Number(l.quantity); try { return p !== null && q > 0 ? { l, r: calcLine({ quantity: q, unit_price: p, discount: 0, tax_rate: Number(l.tax_rate) || 0, tax_treatment: l.tax_treatment as any }, invoice.supply_type) } : null; } catch { return null; } });
  const ok = parsed.length > 0 && parsed.every(Boolean);
  const totals = ok ? sumTotals(parsed.map((x) => x!.r), false) : null;
  const set = (i: number, patch: any) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const add = () => setLines((ls) => [...ls, { description: "", sac_code: items[0]?.sac_code ?? "", quantity: "1", unit_price: "", tax_rate: String(items[0]?.tax_rate ?? 18), tax_treatment: "taxable", keep: true }]);
  const submit = async () => {
    if (!ok) { toast.err(new Error("Fix the line items first")); return; }
    setBusy(true);
    try {
      await post(`/tax-invoices/${invoice.id}/notes`, { note_type: type, date, reason, items: lines.filter((l) => l.keep).map((l) => ({ description: l.description, sac_code: l.sac_code || null, quantity: Number(l.quantity), unit_price: toPaise(l.unit_price)!, discount: 0, tax_rate: Number(l.tax_rate) || 0, tax_treatment: l.tax_treatment })) });
      toast.ok(`${titleCase(type)} note issued`); onSaved(); onClose();
    } catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={`${titleCase(type)} note against ${invoice.invoice_number}`} onClose={onClose} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !ok || reason.trim().length < 5} onClick={submit}>{busy && <Spinner className="h-4 w-4" />}Issue {type} note</button></>}>
      <p className="muted mb-3 text-sm">{type === "credit" ? "A credit note reduces what the client owes (returns, discounts, scope changes). Edit the amounts below to credit only part of a line." : "A debit note increases the amount payable (extra work, under-billing)."} It gets its own number and can't be edited once issued.</p>
      <div className="mb-3 grid gap-3 sm:grid-cols-3"><TextInput className="sm:col-span-2" label="Reason *" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /><TextInput label="Note date" type="date" value={date} onChange={(e) => setDate(e.target.value)} min={invoice.invoice_date} max={todayStr()} /></div>
      <div className="space-y-2">{lines.map((l, i) => (
        <div key={i} className={`rounded-lg border p-2.5 ${l.keep ? "border-surface-line dark:border-night-line" : "opacity-50"}`}>
          <label className="mb-1.5 flex items-center gap-2 text-xs font-semibold"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={l.keep} onChange={(e) => set(i, { keep: e.target.checked })} />Include this line</label>
          <div className="grid gap-2 sm:grid-cols-12"><input className="input sm:col-span-5" value={l.description} onChange={(e) => set(i, { description: e.target.value })} aria-label="Description" /><input className="input sm:col-span-2 font-mono" value={l.sac_code} onChange={(e) => set(i, { sac_code: e.target.value })} aria-label="SAC" placeholder="SAC" />
            <input className="input sm:col-span-1" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} aria-label="Quantity" /><input className="input sm:col-span-2" value={l.unit_price} onChange={(e) => set(i, { unit_price: e.target.value })} aria-label="Rate" placeholder="₹ rate" /><input className="input sm:col-span-2" value={l.tax_rate} onChange={(e) => set(i, { tax_rate: e.target.value })} aria-label="GST rate" placeholder="GST %" disabled={l.tax_treatment !== "taxable"} /></div>
        </div>))}</div>
      <button type="button" className="btn-secondary mt-2" onClick={add}><Plus className="h-4 w-4" />Add line</button>
      {totals && <p className="mt-3 text-right text-sm font-bold">Note total: {inr(totals.grand_total)} <span className="muted font-normal">({inr(totals.taxable_total)} + GST {inr(totals.tax_total)})</span></p>}
    </Modal>
  );
}

// ───────────── Tax invoice ─────────────
export function TaxInvoiceDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast();
  const { data, loading, error, reload } = useFetch<any>(`/tax-invoices/${id}`);
  const [modal, setModal] = useState<string | null>(null);
  const [voidPay, setVoidPay] = useState<any>(null);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Invoice not found"} onRetry={reload} />;
  const { invoice: inv, items, payments, notes, audit, client, project, proforma } = data;
  const draft = inv.status === "draft", issued = inv.status === "issued", cancelled = inv.status === "cancelled";
  const pdfUrl = `/api/tax-invoices/${inv.id}/pdf`;
  const pay: PayTarget = { kind: "tax", id: inv.id, label: inv.invoice_number, client: inv.client_name, max: inv.balance, invoiceDate: inv.invoice_date };
  const msg = `Hello ${client?.contact_person ?? client?.name ?? ""}, please find tax invoice ${inv.invoice_number} for ${inr(inv.grand_total)} from Webjal Studios. Due: ${fmtDate(inv.due_date) === "—" ? "on receipt" : fmtDate(inv.due_date)}.`;
  const issueChecks = [`Number ${inv.invoice_number.startsWith("DRAFT") ? "will be assigned automatically (next in sequence)" : inv.invoice_number}`, "Supplier and customer details are frozen on the invoice", "It can no longer be edited or deleted. Corrections use credit/debit notes or cancellation", "A PDF copy is stored privately as the legal record"];

  return (
    <>
      <Link to="/invoices" className="muted mb-3 inline-flex items-center gap-1.5 text-sm font-semibold hover:text-brand-600"><ArrowLeft className="h-4 w-4" />All invoices</Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5"><h1 className="text-2xl font-extrabold tracking-tight">{draft ? `Draft tax invoice #${inv.id}` : inv.invoice_number}</h1>
            <Badge value={draft ? "pending" : cancelled ? "cancelled" : inv.is_overdue ? "overdue" : inv.payment_status} label={draft ? "Draft" : cancelled ? "Cancelled" : inv.is_overdue ? "Overdue" : undefined} /></div>
          <p className="muted mt-0.5 text-sm"><Link className="font-semibold text-brand-600 hover:underline" to={`/clients/${inv.client_id}`}>{inv.client_name}</Link> · {fmtDate(inv.invoice_date)}{project ? <> · <Link className="text-brand-600 hover:underline" to={`/projects/${project.id}`}>{project.name}</Link></> : ""}{proforma ? <> · from <Link className="text-brand-600 hover:underline" to={`/invoices/proforma/${proforma.id}`}>{proforma.invoice_number}</Link></> : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" onClick={() => setModal("pdf")}><Eye className="h-4 w-4" />Preview</button>
          <a className="btn-secondary" href={`${pdfUrl}?download=1`}><Download className="h-4 w-4" />PDF</a>
          {draft && <><Link className="btn-secondary" to={`/invoices/tax/${inv.id}/edit`}><Pencil className="h-4 w-4" />Edit</Link><button className="btn-ghost text-red-600 dark:text-red-400" onClick={() => setModal("delete")} aria-label="Delete draft"><Trash2 className="h-4 w-4" /></button>
            <button className="btn-primary" onClick={() => setModal("issue")} disabled={!data.supplier_ready}><Send className="h-4 w-4" />Issue invoice</button></>}
          {issued && <><button className="btn-secondary" onClick={() => setModal("email")}><Mail className="h-4 w-4" />Email</button>
            <a className="btn-secondary" target="_blank" rel="noreferrer noopener" href={whatsappLink(client?.phone, msg)}><MessageCircle className="h-4 w-4" />WhatsApp</a>
            {inv.balance > 0 && <button className="btn-primary" onClick={() => setModal("pay")}><Wallet className="h-4 w-4" />Record payment</button>}</>}
        </div>
      </div>

      {draft && !data.supplier_ready && <div className="mb-4 flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"><AlertTriangle className="h-4 w-4 shrink-0" />Add your GSTIN, state and address in <Link className="font-bold underline" to="/settings">Settings → Business &amp; invoicing</Link> before issuing.</div>}
      {issued && <div className="mb-4 flex items-start gap-2 rounded-xl border border-brand-200 bg-brand-50 p-3 text-sm dark:border-brand-500/30 dark:bg-brand-500/10"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" /><span>This invoice is issued and <b>locked</b>. To correct it, raise a credit or debit note, or cancel it if no payments are recorded.</span></div>}
      {cancelled && <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"><Ban className="mt-0.5 h-4 w-4 shrink-0" /><span>Cancelled on {fmtDate(inv.cancelled_at)}: {inv.cancel_reason}. The number {inv.invoice_number} stays on record and is never reused.</span></div>}

      {issued && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[["Invoice value", inr(inv.grand_total)], ["Credit / debit notes", inv.adjustment_total ? `${inv.adjustment_total > 0 ? "+" : ""}${inr(inv.adjustment_total)}` : "—"], ["Received", inr(inv.amount_paid)], ["Balance due", inr(inv.balance)]].map(([l, v], i) => (
            <div key={l} className="card p-4"><p className="muted text-xs font-semibold">{l}</p><p className={`text-lg font-extrabold ${i === 3 && inv.balance > 0 ? (inv.is_overdue ? "text-red-600" : "") : ""}`}>{v}</p></div>))}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <section className="card overflow-hidden"><Head title="Line items"><span className="muted text-xs">{inv.supply_type === "intra" ? "Intra-state: CGST + SGST" : "Inter-state: IGST"} · Place of supply {inv.place_of_supply} ({inv.place_of_supply_code})</span></Head>
            <ItemsTable items={items} supply={inv.supply_type} /><div className="border-t border-surface-line dark:border-night-line"><Totals inv={inv} supply={inv.supply_type} /></div></section>

          {!draft && (
            <section className="card overflow-hidden"><Head title="Payments">{issued && inv.balance > 0 && <button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setModal("pay")}><Plus className="h-3.5 w-3.5" />Record payment</button>}</Head>
              {payments.length === 0 ? <EmptyState icon={<Wallet className="h-5 w-5" />} title="No payments yet" hint={issued ? "Record each payment as it arrives. Partial payments are fine." : undefined} /> : (
                <div className="overflow-x-auto"><table className="w-full min-w-[520px]"><thead className="border-b border-surface-line dark:border-night-line"><tr><th className="th">Date</th><th className="th">Method</th><th className="th">Reference</th><th className="th text-right">Amount</th><th className="th" /></tr></thead>
                  <tbody className="divide-y divide-surface-line dark:divide-night-line">{payments.map((p: any) => (
                    <tr key={p.id} className={p.status === "void" ? "opacity-50" : ""}><td className="td">{fmtDate(p.payment_date)}</td><td className="td">{METHODS[p.method]}</td><td className="td">{p.transaction_id ?? "—"}{p.status === "void" && <p className="text-xs text-red-600">Voided: {p.void_reason}</p>}</td>
                      <td className={`td text-right font-semibold ${p.status === "void" ? "line-through" : ""}`}>{inr(p.amount)}</td>
                      <td className="td text-right">{p.status === "recorded" && <button className="btn-ghost px-2 py-1 text-xs text-red-600 dark:text-red-400" onClick={() => setVoidPay(p)}>Void</button>}</td></tr>))}</tbody></table></div>
              )}</section>
          )}

          {issued && (
            <section className="card overflow-hidden"><Head title="Credit & debit notes"><div className="flex gap-2"><button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setModal("credit")}><FilePlus2 className="h-3.5 w-3.5" />Credit note</button><button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setModal("debit")}><FilePlus2 className="h-3.5 w-3.5" />Debit note</button></div></Head>
              {notes.length === 0 ? <p className="muted p-5 text-sm">None. Use a credit note to reduce the invoice after it's issued, or a debit note to add to it.</p> : (
                <ul className="divide-y divide-surface-line dark:divide-night-line">{notes.map((n: any) => (
                  <li key={n.id} className="flex items-center justify-between gap-3 px-5 py-3"><div><p className="text-sm font-semibold">{n.note_number} <span className="muted font-normal">· {titleCase(n.note_type)} note · {fmtDate(n.note_date)}</span></p><p className="muted text-xs">{n.reason}</p></div>
                    <div className="flex items-center gap-2"><span className="text-sm font-bold">{n.note_type === "credit" ? "-" : "+"}{inr(n.grand_total)}</span><a className="btn-ghost p-2" href={`/api/tax-invoices/notes/${n.id}/pdf?download=1`} aria-label={`Download ${n.note_number}`}><Download className="h-4 w-4" /></a></div></li>))}</ul>
              )}</section>
          )}
        </div>

        <div className="space-y-5">
          <section className="card p-5"><h2 className="mb-2 text-sm font-bold">Bill to</h2>
            <p className="text-sm font-semibold">{client.business_name ?? client.name}</p><p className="muted text-sm">{client.contact_person ?? ""}</p>
            <p className="muted whitespace-pre-wrap text-sm">{[client.billing_address, client.city, client.state, client.pin_code].filter(Boolean).join(", ")}</p>
            <p className="mt-1 text-sm">GSTIN: <span className="font-mono">{client.gstin ?? "Unregistered"}</span></p></section>
          {(inv.payment_terms || inv.notes || inv.terms) && <section className="card space-y-3 p-5 text-sm">
            {inv.payment_terms && <div><p className="muted text-xs font-semibold">Payment terms</p><p className="whitespace-pre-wrap">{inv.payment_terms}</p></div>}
            {inv.notes && <div><p className="muted text-xs font-semibold">Notes</p><p className="whitespace-pre-wrap">{inv.notes}</p></div>}
            {inv.terms && <div><p className="muted text-xs font-semibold">Terms &amp; conditions</p><p className="muted whitespace-pre-wrap">{inv.terms}</p></div>}</section>}
          {issued && inv.balance > 0 && !notes.length && payments.every((p: any) => p.status === "void") && <button className="btn-secondary w-full text-red-600 dark:text-red-400" onClick={() => setModal("cancel")}><Ban className="h-4 w-4" />Cancel this invoice</button>}
          <section className="card p-5"><h2 className="mb-3 text-sm font-bold">Audit trail</h2>
            {audit.length === 0 ? <p className="muted text-sm">No entries yet.</p> : <ol className="space-y-2.5">{audit.map((a: any) => (
              <li key={a.id} className="border-l-2 border-brand-200 pl-3 dark:border-brand-500/40"><p className="text-sm font-semibold">{titleCase(a.action.replace(/^tax_invoice\./, "").replace(/[._]/g, " "))}</p><p className="muted text-xs">{a.user_name ?? "System"} · {fmtDateTime(a.created_at)}</p></li>))}</ol>}</section>
        </div>
      </div>

      {modal === "pdf" && <PdfPreviewModal url={pdfUrl} title={draft ? "Draft preview" : inv.invoice_number} onClose={() => setModal(null)} />}
      {modal === "email" && <EmailModal url={`/tax-invoices/${inv.id}/email`} defaultTo={client.email ?? ""} onClose={() => setModal(null)} />}
      {modal === "pay" && <PaymentModal target={pay} onClose={() => setModal(null)} onSaved={reload} />}
      {(modal === "credit" || modal === "debit") && <NoteModal invoice={inv} items={items} type={modal} onClose={() => setModal(null)} onSaved={reload} />}
      {modal === "delete" && <ConfirmDialog danger title="Delete this draft?" confirmLabel="Delete draft" message="The draft is removed. No invoice number has been used." onClose={() => setModal(null)} onConfirm={async () => { try { await del(`/tax-invoices/${inv.id}`); toast.ok("Draft deleted"); nav("/invoices"); } catch (x) { toast.err(x); setModal(null); } }} />}
      {modal === "issue" && <ConfirmDialog title="Issue this tax invoice?" confirmLabel="Issue invoice" message={<><span className="mb-2 block">Issuing is a legal step. Please check:</span><ul className="list-disc space-y-1 pl-5">{issueChecks.map((c) => <li key={c}>{c}</li>)}</ul><span className="mt-2 block font-bold">{client.business_name ?? client.name} · {inr(inv.grand_total)}</span></>} onClose={() => setModal(null)}
        onConfirm={async () => { try { const r = await post(`/tax-invoices/${inv.id}/issue`, { confirm: true }); toast.ok(`Issued as ${r.invoice_number}`); setModal(null); reload(); } catch (x) { toast.err(x); setModal(null); } }} />}
      {modal === "cancel" && <ReasonModal danger title={`Cancel ${inv.invoice_number}`} label="Reason for cancelling" confirm="Cancel invoice" onClose={() => setModal(null)} onSubmit={async (reason) => { try { await post(`/tax-invoices/${inv.id}/cancel`, { reason }); toast.ok("Invoice cancelled"); setModal(null); reload(); } catch (x) { toast.err(x); } }} />}
      {voidPay && <ReasonModal danger title={`Void payment of ${inr(voidPay.amount)}`} label="Why is this payment being voided?" confirm="Void payment" onClose={() => setVoidPay(null)} onSubmit={async (reason) => { try { await post(`/payments/${voidPay.id}/void`, { reason }); toast.ok("Payment voided"); setVoidPay(null); reload(); } catch (x) { toast.err(x); } }} />}
    </>
  );
}

// ───────────── Proforma ─────────────
export function ProformaDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast();
  const { data, loading, error, reload } = useFetch<any>(`/proforma/${id}`);
  const [modal, setModal] = useState<string | null>(null);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Proforma not found"} onRetry={reload} />;
  const { invoice: inv, items, advances, advance_received, client, tax_invoice } = data;
  const open = ["draft", "sent", "accepted"].includes(inv.status);
  const pdfUrl = `/api/proforma/${inv.id}/pdf`;
  const status = async (s: string) => { try { await post(`/proforma/${inv.id}/status`, { status: s }); toast.ok(`Marked ${s}`); reload(); } catch (x) { toast.err(x); } };
  const pay: PayTarget = { kind: "proforma", id: inv.id, label: inv.invoice_number, client: inv.client_name, max: Math.max(inv.grand_total - advance_received, 0) };
  const msg = `Hello ${client?.contact_person ?? client?.name ?? ""}, please find proforma invoice ${inv.invoice_number} for ${inr(inv.grand_total)} from Webjal Studios (valid until ${fmtDate(inv.valid_until)}).`;
  const checks: [string, boolean][] = [["Client has a state / place of supply", !!client.state_code], ["Every line has a SAC code", items.every((i: any) => !!i.sac_code)], ["Client is active", client.status !== "archived"]];

  return (
    <>
      <Link to="/invoices" className="muted mb-3 inline-flex items-center gap-1.5 text-sm font-semibold hover:text-brand-600"><ArrowLeft className="h-4 w-4" />All invoices</Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div><div className="flex flex-wrap items-center gap-2.5"><h1 className="text-2xl font-extrabold tracking-tight">{inv.invoice_number}</h1><Badge value={inv.display_status} /><span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">Proforma — not a tax invoice</span></div>
          <p className="muted mt-0.5 text-sm"><Link className="font-semibold text-brand-600 hover:underline" to={`/clients/${inv.client_id}`}>{inv.client_name}</Link> · {fmtDate(inv.issue_date)} · valid until {fmtDate(inv.valid_until)}</p></div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" onClick={() => setModal("pdf")}><Eye className="h-4 w-4" />Preview</button>
          <a className="btn-secondary" href={`${pdfUrl}?download=1`}><Download className="h-4 w-4" />PDF</a>
          {["draft", "sent"].includes(inv.status) && <Link className="btn-secondary" to={`/invoices/proforma/${inv.id}/edit`}><Pencil className="h-4 w-4" />Edit</Link>}
          {open && <><button className="btn-secondary" onClick={() => setModal("email")}><Mail className="h-4 w-4" />Email</button><a className="btn-secondary" target="_blank" rel="noreferrer noopener" href={whatsappLink(client?.phone, msg)}><MessageCircle className="h-4 w-4" />WhatsApp</a></>}
          {open && <button className="btn-secondary" onClick={() => setModal("advance")} disabled={pay.max <= 0}><Wallet className="h-4 w-4" />Record advance</button>}
          {open && <button className="btn-primary" onClick={() => setModal("convert")}><ReceiptText className="h-4 w-4" />Convert to tax invoice</button>}
        </div>
      </div>
      {inv.status === "converted" && tax_invoice && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm dark:border-emerald-500/30 dark:bg-emerald-500/10">Converted to <Link className="font-bold text-emerald-700 underline dark:text-emerald-300" to={`/invoices/tax/${tax_invoice.id}`}>{tax_invoice.status === "draft" ? `draft tax invoice #${tax_invoice.id}` : tax_invoice.invoice_number}</Link>. This proforma is now locked.</div>}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <section className="card overflow-hidden"><Head title="Line items"><span className="muted text-xs">{inv.supply_type === "intra" ? "CGST + SGST" : "IGST"} · {inv.place_of_supply}</span></Head><ItemsTable items={items} supply={inv.supply_type} /><div className="border-t border-surface-line dark:border-night-line"><Totals inv={inv} supply={inv.supply_type} /></div></section>
          <section className="card overflow-hidden"><Head title="Advance payments"><span className="muted text-xs">Received: {inr(advance_received)}</span></Head>
            {advances.length === 0 ? <p className="muted p-5 text-sm">No advance recorded. Advances are applied to the tax invoice automatically when it's issued.</p> : <ul className="divide-y divide-surface-line dark:divide-night-line">{advances.map((a: any) => <li key={a.id} className={`flex justify-between px-5 py-3 text-sm ${a.status === "void" ? "opacity-50 line-through" : ""}`}><span>{fmtDate(a.payment_date)} · {METHODS[a.method]}{a.transaction_id ? ` · ${a.transaction_id}` : ""}</span><span className="font-bold">{inr(a.amount)}</span></li>)}</ul>}</section>
        </div>
        <div className="space-y-5">
          <section className="card p-5"><h2 className="mb-2 text-sm font-bold">Bill to</h2><p className="text-sm font-semibold">{client.business_name ?? client.name}</p><p className="muted whitespace-pre-wrap text-sm">{[client.billing_address, client.city, client.state, client.pin_code].filter(Boolean).join(", ")}</p><p className="mt-1 text-sm">GSTIN: <span className="font-mono">{client.gstin ?? "Unregistered"}</span></p></section>
          {open && <section className="card space-y-2 p-5"><h2 className="text-sm font-bold">Status</h2>
            {inv.status === "draft" && <button className="btn-secondary w-full" onClick={() => status("sent")}><Send className="h-4 w-4" />Mark as sent</button>}
            {["draft", "sent"].includes(inv.status) && <button className="btn-secondary w-full" onClick={() => status("accepted")}>Mark as accepted</button>}
            <button className="btn-secondary w-full text-red-600 dark:text-red-400" onClick={() => setModal("cancel")}><Ban className="h-4 w-4" />Cancel proforma</button>
            {inv.status === "draft" && <button className="btn-ghost w-full text-red-600 dark:text-red-400" onClick={() => setModal("delete")}><Trash2 className="h-4 w-4" />Delete draft</button>}</section>}
        </div>
      </div>
      {modal === "pdf" && <PdfPreviewModal url={pdfUrl} title={inv.invoice_number} onClose={() => setModal(null)} />}
      {modal === "email" && <EmailModal url={`/proforma/${inv.id}/email`} defaultTo={client.email ?? ""} onClose={() => setModal(null)} />}
      {modal === "advance" && <PaymentModal target={pay} onClose={() => setModal(null)} onSaved={reload} />}
      {modal === "cancel" && <ConfirmDialog danger title="Cancel this proforma invoice?" confirmLabel="Cancel proforma" message="It stays on record as cancelled." onClose={() => setModal(null)} onConfirm={async () => { await status("cancelled"); setModal(null); }} />}
      {modal === "delete" && <ConfirmDialog danger title="Delete this draft?" confirmLabel="Delete draft" message="The draft proforma invoice is permanently removed." onClose={() => setModal(null)} onConfirm={async () => { try { await del(`/proforma/${inv.id}`); toast.ok("Draft deleted"); nav("/invoices"); } catch (x) { toast.err(x); setModal(null); } }} />}
      {modal === "convert" && <ConfirmDialog title="Convert to a tax invoice?" confirmLabel="Convert to draft tax invoice" message={<><span className="mb-2 block">This creates a <b>draft</b> tax invoice from these lines, which you then review and issue. Validation:</span>
        <ul className="space-y-1">{checks.map(([l, ok]) => <li key={l} className={ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-600"}>{ok ? "✓" : "✗"} {l}</li>)}</ul><span className="muted mt-2 block text-xs">Advances ({inr(advance_received)}) move onto the tax invoice when it's issued. The proforma is locked after conversion.</span></>} onClose={() => setModal(null)}
        onConfirm={async () => { try { const r = await post(`/proforma/${inv.id}/convert`, { confirm: true }); toast.ok("Draft tax invoice created"); nav(`/invoices/tax/${r.tax_invoice_id}`); } catch (x) { toast.err(x); setModal(null); } }} />}
    </>
  );
}
