import { useRef, useState, type FormEvent } from "react";
import { post } from "../lib/api";
import { ApiError } from "../lib/api";
import { useToast } from "../lib/app";
import { METHODS, inr, todayStr, toPaise, toRupees } from "../lib/format";
import { Modal, SelectInput, Spinner, TextArea, TextInput } from "./ui";

export interface PayTarget { kind: "tax" | "proforma"; id: number; label: string; client: string; max: number; invoiceDate?: string }

export default function PaymentModal({ target, onClose, onSaved }: { target: PayTarget; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const key = useRef(crypto.randomUUID()); // one key per opened form: a double click can never record two payments
  const [f, setF] = useState({ amount: toRupees(target.max), payment_date: todayStr(), method: "upi", transaction_id: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [dup, setDup] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e?: FormEvent, confirm = false) => {
    e?.preventDefault();
    const amount = toPaise(f.amount);
    if (!amount || amount <= 0) { toast.err(new Error("Enter an amount above zero")); return; }
    setBusy(true);
    try {
      await post("/payments", { [target.kind === "tax" ? "tax_invoice_id" : "proforma_invoice_id"]: target.id, amount, payment_date: f.payment_date, method: f.method, transaction_id: f.transaction_id, notes: f.notes, idempotency_key: key.current, confirm_duplicate: confirm || undefined });
      toast.ok("Payment recorded"); onSaved(); onClose();
    } catch (x) {
      if (x instanceof ApiError && x.code === "possible_duplicate") setDup(true); else toast.err(x);
    } finally { setBusy(false); }
  };
  return (
    <Modal title={target.kind === "proforma" ? "Record advance payment" : "Record payment"} onClose={onClose} footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      {dup ? <button className="btn-danger" disabled={busy} onClick={() => submit(undefined, true)}>{busy && <Spinner className="h-4 w-4" />}Yes, record it again</button>
        : <button form="pay-form" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}Record payment</button>}
    </>}>
      <p className="mb-3 text-sm"><span className="font-bold">{target.label}</span> · {target.client}<br /><span className="muted">{target.kind === "proforma" ? "Advance received so far is applied to the tax invoice when it's issued." : "Outstanding balance"}: {inr(target.max)}</span></p>
      {dup && <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">A payment with the same amount, date and method was recorded for this invoice a moment ago. Only record it again if this is a genuinely separate payment.</div>}
      <form id="pay-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <TextInput label="Amount (₹) *" inputMode="decimal" value={f.amount} onChange={(e) => { setDup(false); set("amount")(e); }} required />
        <TextInput label="Payment date *" type="date" value={f.payment_date} onChange={set("payment_date")} max={todayStr()} min={target.invoiceDate} required />
        <SelectInput label="Method" value={f.method} onChange={set("method")}>{(["upi", "bank_transfer", "cash", "other"] as const).map((m) => <option key={m} value={m}>{METHODS[m]}</option>)}</SelectInput>
        <TextInput label="Transaction / reference ID" value={f.transaction_id} onChange={set("transaction_id")} maxLength={100} hint="Each ID can be recorded only once per invoice." />
        <TextArea className="sm:col-span-2" label="Notes" value={f.notes} onChange={set("notes")} maxLength={500} />
      </form>
    </Modal>
  );
}
