import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { get, post, put, useFetch } from "../lib/api";
import { useToast } from "../lib/app";
import { GST_RATES, addDaysStr, inr, titleCase, todayStr, toPaise, toRupees } from "../lib/format";
import { calcLine, sumTotals, type LineResult } from "../../worker/lib/gst"; // the very same maths the server uses
import { ErrorState, PageLoader, SelectInput, Spinner, TextArea, TextInput } from "./ui";

interface Line { key: number; service_id: number | null; description: string; sac_code: string; quantity: string; unit_price: string; discount: string; discount_mode: "amount" | "percent"; tax_rate: string; tax_treatment: "taxable" | "exempt" | "zero_rated" }
let keySeq = 1;
const blank = (): Line => ({ key: keySeq++, service_id: null, description: "", sac_code: "", quantity: "1", unit_price: "", discount: "", discount_mode: "amount", tax_rate: "18", tax_treatment: "taxable" });

function calc(l: Line, supply: "intra" | "inter"): { r: LineResult | null; discountPaise: number; error?: string } {
  const price = toPaise(l.unit_price || "0"), qty = Number(l.quantity);
  if (price === null || !Number.isFinite(qty) || qty <= 0) return { r: null, discountPaise: 0, error: "Enter a quantity and price" };
  try {
    const gross = calcLine({ quantity: qty, unit_price: price, discount: 0, tax_rate: 0, tax_treatment: "exempt" }, supply).gross;
    const d = l.discount.trim() === "" ? 0 : l.discount_mode === "percent" ? Math.round((gross * Number(l.discount)) / 100) : toPaise(l.discount);
    if (d === null || !Number.isFinite(d) || d < 0) return { r: null, discountPaise: 0, error: "Invalid discount" };
    return { r: calcLine({ quantity: qty, unit_price: price, discount: d, tax_rate: Number(l.tax_rate) || 0, tax_treatment: l.tax_treatment }, supply), discountPaise: d };
  } catch (e) { return { r: null, discountPaise: 0, error: (e as Error).message }; }
}

export default function InvoiceEditor({ kind }: { kind: "tax" | "proforma" }) {
  const { id } = useParams();
  const [qs] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const editing = !!id;
  const base = kind === "tax" ? "/tax-invoices" : "/proforma";
  const biz = useFetch<any>("/business");
  const lookups = useFetch<any>("/lookups");
  const existing = useFetch<any>(editing ? `${base}/${id}` : null);
  const clientsRes = useFetch<any>("/clients?status=active&pageSize=100&sort=name");

  const [f, setF] = useState({ client_id: qs.get("client") ?? "", project_id: qs.get("project") ?? "", date: todayStr(), due_date: "", place: "", payment_terms: "", notes: "", terms: "", reverse_charge: false });
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [client, setClient] = useState<any>(null);
  const [prices, setPrices] = useState<Record<number, number>>({});
  const [projects, setProjects] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(!editing);

  // Load an existing draft / proforma into the form
  useEffect(() => {
    if (!editing || !existing.data || loaded) return;
    const inv = existing.data.invoice;
    if (kind === "tax" ? inv.status !== "draft" : !["draft", "sent"].includes(inv.status)) { nav(`/invoices/${kind}/${id}`, { replace: true }); return; }
    setF({ client_id: String(inv.client_id), project_id: inv.project_id ? String(inv.project_id) : "", date: kind === "tax" ? inv.invoice_date : inv.issue_date, due_date: (kind === "tax" ? inv.due_date : inv.valid_until) ?? "", place: "",
      payment_terms: inv.payment_terms ?? "", notes: inv.notes ?? "", terms: inv.terms ?? "", reverse_charge: !!inv.reverse_charge });
    setLines(existing.data.items.map((it: any) => ({ key: keySeq++, service_id: it.service_id, description: it.description, sac_code: it.sac_code ?? "", quantity: String(it.quantity), unit_price: toRupees(it.unit_price), discount: it.discount ? toRupees(it.discount) : "", discount_mode: "amount" as const, tax_rate: String(it.tax_rate), tax_treatment: it.tax_treatment })));
    setLoaded(true);
  }, [existing.data]); // eslint-disable-line

  // New documents start with the business defaults
  useEffect(() => { if (!editing && biz.data) setF((x) => ({ ...x, payment_terms: x.payment_terms || biz.data.default_payment_terms, terms: x.terms || biz.data.default_invoice_terms, due_date: x.due_date || (kind === "proforma" ? addDaysStr(x.date, biz.data.proforma_validity_days) : "") })); }, [biz.data]); // eslint-disable-line

  useEffect(() => {
    if (!f.client_id) { setClient(null); setProjects([]); setPrices({}); return; }
    get(`/clients/${f.client_id}`).then((r) => setClient(r.client)).catch(() => setClient(null));
    get(`/clients/${f.client_id}/prices`).then((r) => setPrices(Object.fromEntries(r.prices.map((p: any) => [p.service_id, p.price])))).catch(() => setPrices({}));
    if (kind === "tax") get(`/projects?client_id=${f.client_id}&pageSize=100`).then((r) => setProjects(r.projects)).catch(() => setProjects([]));
  }, [f.client_id]); // eslint-disable-line

  const supplierCode: string = biz.data?.business_state_code ?? "";
  const placeCode: string = f.place || client?.state_code || biz.data?.states?.find((s: any) => s.name === client?.state)?.code || "";
  const placeName = biz.data?.states?.find((s: any) => s.code === placeCode)?.name;
  const supply: "intra" | "inter" = placeCode && supplierCode && placeCode === supplierCode ? "intra" : "inter";
  const calcs = useMemo(() => lines.map((l) => calc(l, supply)), [lines, supply]);
  const valid = calcs.every((c) => c.r);
  const totals = useMemo(() => (valid ? sumTotals(calcs.map((c) => c.r!), !!biz.data?.round_off_invoice) : null), [calcs, valid, biz.data]);

  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addService = (sid: string) => {
    const s = lookups.data?.services.find((x: any) => String(x.id) === sid);
    if (!s) return;
    const price = prices[s.id] ?? s.default_price;
    const row: Line = { ...blank(), service_id: s.id, description: s.name, sac_code: s.sac_code ?? "", unit_price: price ? toRupees(price) : "", tax_rate: String(s.tax_rate) };
    setLines((ls) => (ls.length === 1 && !ls[0].description && !ls[0].unit_price ? [row] : [...ls, row]));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.client_id) { toast.err(new Error("Choose a client")); return; }
    if (!valid || !totals) { toast.err(new Error("Fix the highlighted line items first")); return; }
    if (lines.some((l) => !l.description.trim())) { toast.err(new Error("Every line needs a description")); return; }
    setBusy(true);
    const body = {
      client_id: Number(f.client_id), project_id: f.project_id ? Number(f.project_id) : null, date: f.date, due_date: f.due_date || null, place_of_supply_code: f.place || null,
      payment_terms: f.payment_terms, notes: f.notes, terms: f.terms, reverse_charge: f.reverse_charge,
      items: lines.map((l, i) => ({ service_id: l.service_id, description: l.description, sac_code: l.sac_code || null, quantity: Number(l.quantity), unit_price: toPaise(l.unit_price || "0"), discount: calcs[i].discountPaise, tax_rate: l.tax_treatment === "taxable" ? Number(l.tax_rate) || 0 : 0, tax_treatment: l.tax_treatment })),
    };
    try {
      const r = editing ? await put(`${base}/${id}`, body) : await post(base, body);
      toast.ok(editing ? "Saved" : kind === "tax" ? "Draft saved" : "Proforma invoice created");
      nav(`/invoices/${kind}/${editing ? id : r.id}`);
    } catch (x) { toast.err(x); } finally { setBusy(false); }
  };

  if (biz.loading || (editing && existing.loading && !existing.data)) return <PageLoader />;
  if (existing.error) return <ErrorState message={existing.error} onRetry={existing.reload} />;
  const label = kind === "tax" ? "tax invoice" : "proforma invoice";
  const needsProfile = biz.data && !biz.data.business_state_code;

  return (
    <form onSubmit={submit}>
      <Link to="/invoices" className="muted mb-3 inline-flex items-center gap-1.5 text-sm font-semibold hover:text-brand-600"><ArrowLeft className="h-4 w-4" />All invoices</Link>
      <h1 className="mb-1 text-2xl font-extrabold tracking-tight">{editing ? `Edit ${label}` : `New ${label}`}</h1>
      <p className="muted mb-5 text-sm">{kind === "tax" ? "Saved as a draft first. The legal invoice number is assigned only when you issue it." : "Not a tax invoice. Use it to quote and collect advances; convert it to a tax invoice later."}</p>
      {needsProfile && <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">Set your business state and GSTIN first in <Link className="font-bold underline" to="/settings">Settings → Business &amp; invoicing</Link>, otherwise GST can't be split correctly.</div>}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <section className="card grid gap-3 p-5 sm:grid-cols-2">
            <SelectInput label="Client *" value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value, project_id: "" })} required disabled={editing && kind === "proforma" && false}>
              <option value="">Select client</option>
              {clientsRes.data?.clients.map((c: any) => <option key={c.id} value={c.id}>{c.name}{c.business_name ? ` — ${c.business_name}` : ""}</option>)}
              {client && !clientsRes.data?.clients.some((c: any) => c.id === client.id) && <option value={client.id}>{client.name}</option>}
            </SelectInput>
            {kind === "tax" ? (
              <SelectInput label="Project (optional)" value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })} disabled={!f.client_id}>
                <option value="">None</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </SelectInput>
            ) : <div />}
            <TextInput label={kind === "tax" ? "Invoice date *" : "Issue date *"} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required max={kind === "tax" ? todayStr() : undefined} />
            <TextInput label={kind === "tax" ? "Due date" : "Valid until"} type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} min={f.date} />
            <SelectInput label="Place of supply" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })}>
              <option value="">{client ? `Client's state${placeName ? ` — ${placeName}` : " (not set)"}` : "Auto (client's state)"}</option>
              {biz.data?.states.map((s: any) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
            </SelectInput>
            <div className="flex items-end"><p className={`rounded-lg px-3 py-2 text-sm font-semibold ${supply === "intra" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300"}`}>
              {placeCode ? (supply === "intra" ? "Intra-state supply: CGST + SGST" : "Inter-state supply: IGST") : "Choose a client to determine CGST/SGST or IGST"}</p></div>
            {kind === "tax" && <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={f.reverse_charge} onChange={(e) => setF({ ...f, reverse_charge: e.target.checked })} />Tax is payable on reverse charge</label>}
          </section>

          <section className="card p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold">Line items</h2>
              <select className="input w-auto max-w-[16rem]" value="" onChange={(e) => addService(e.target.value)} aria-label="Add a service from the catalogue"><option value="">+ Add from services…</option>{lookups.data?.services.map((s: any) => <option key={s.id} value={s.id}>{s.name}{prices[s.id] ? " (client price)" : ""}</option>)}</select>
            </div>
            <div className="space-y-3">
              {lines.map((l, i) => {
                const c = calcs[i];
                return (
                  <div key={l.key} className={`rounded-xl border p-3 ${c.error ? "border-red-300 dark:border-red-500/50" : "border-surface-line dark:border-night-line"}`}>
                    <div className="grid gap-2 sm:grid-cols-12">
                      <div className="sm:col-span-7"><label className="label">Description *</label><input className="input" aria-label="Description" value={l.description} onChange={(e) => setLine(l.key, { description: e.target.value })} maxLength={500} required placeholder="e.g. Website development — 5 pages" /></div>
                      <div className="sm:col-span-3"><label className="label">SAC {kind === "tax" ? "*" : ""}</label><input className="input font-mono" aria-label="SAC code" inputMode="numeric" value={l.sac_code} onChange={(e) => setLine(l.key, { sac_code: e.target.value.replace(/\D/g, "").slice(0, 8) })} placeholder="998314" /></div>
                      <div className="sm:col-span-2"><label className="label">Qty</label><input className="input" aria-label="Quantity" inputMode="decimal" value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} /></div>
                      <div className="sm:col-span-3"><label className="label">Rate (₹)</label><input className="input" aria-label="Rate (₹)" inputMode="decimal" value={l.unit_price} onChange={(e) => setLine(l.key, { unit_price: e.target.value })} placeholder="0.00" /></div>
                      <div className="sm:col-span-3"><label className="label">Discount</label>
                        <div className="flex gap-1"><input className="input" aria-label="Discount" inputMode="decimal" value={l.discount} onChange={(e) => setLine(l.key, { discount: e.target.value })} placeholder="0" />
                          <select className="input w-16 px-1" value={l.discount_mode} onChange={(e) => setLine(l.key, { discount_mode: e.target.value as any })} aria-label="Discount type"><option value="amount">₹</option><option value="percent">%</option></select></div></div>
                      <div className="sm:col-span-3"><label className="label">GST treatment</label>
                        <select className="input" aria-label="GST treatment" value={l.tax_treatment} onChange={(e) => setLine(l.key, { tax_treatment: e.target.value as any })}><option value="taxable">Taxable</option><option value="exempt">Exempt</option><option value="zero_rated">Zero-rated</option></select></div>
                      <div className="sm:col-span-3"><label className="label">GST rate</label>
                        <select className="input" aria-label="GST rate" value={GST_RATES.includes(Number(l.tax_rate)) ? l.tax_rate : "custom"} disabled={l.tax_treatment !== "taxable"} onChange={(e) => setLine(l.key, { tax_rate: e.target.value === "custom" ? "" : e.target.value })}>
                          {GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}<option value="custom">Other…</option></select>
                        {!GST_RATES.includes(Number(l.tax_rate)) && l.tax_treatment === "taxable" && <input className="input mt-1" aria-label="Custom GST rate %" inputMode="decimal" value={l.tax_rate} onChange={(e) => setLine(l.key, { tax_rate: e.target.value })} placeholder="Rate %" />}</div>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-sm">
                      {c.r ? <span className="muted">Taxable {inr(c.r.taxable_value)} · GST {inr(c.r.tax)} · <span className="font-bold text-ink dark:text-slate-100">Line total {inr(c.r.line_total)}</span></span> : <span className="text-red-600">{c.error}</span>}
                      <button type="button" className="btn-ghost p-1.5 text-red-600 dark:text-red-400" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={`Remove line ${i + 1}`}><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </div>
                );
              })}
            </div>
            <button type="button" className="btn-secondary mt-3" onClick={() => setLines((ls) => [...ls, blank()])}><Plus className="h-4 w-4" />Add line</button>
          </section>

          <section className="card grid gap-3 p-5">
            <TextArea label="Payment terms" value={f.payment_terms} onChange={(e) => setF({ ...f, payment_terms: e.target.value })} maxLength={1000} />
            <TextArea label="Notes (shown on the document)" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={2000} />
            <TextArea label="Terms & conditions" rows={4} value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} maxLength={3000} />
          </section>
        </div>

        <aside className="lg:sticky lg:top-20 lg:self-start">
          <div className="card p-5">
            <h2 className="mb-3 text-sm font-bold">Summary</h2>
            {totals ? (
              <dl className="space-y-1.5 text-sm">
                <div className="flex justify-between"><dt className="muted">Subtotal</dt><dd>{inr(totals.subtotal)}</dd></div>
                {totals.discount_total > 0 && <div className="flex justify-between"><dt className="muted">Discount</dt><dd>-{inr(totals.discount_total)}</dd></div>}
                <div className="flex justify-between"><dt className="muted">Taxable value</dt><dd>{inr(totals.taxable_total)}</dd></div>
                {supply === "intra" ? <><div className="flex justify-between"><dt className="muted">CGST</dt><dd>{inr(totals.cgst_total)}</dd></div><div className="flex justify-between"><dt className="muted">SGST</dt><dd>{inr(totals.sgst_total)}</dd></div></> : <div className="flex justify-between"><dt className="muted">IGST</dt><dd>{inr(totals.igst_total)}</dd></div>}
                {totals.round_off !== 0 && <div className="flex justify-between"><dt className="muted">Round off</dt><dd>{inr(totals.round_off)}</dd></div>}
                <div className="mt-2 flex justify-between border-t border-surface-line pt-2 text-base font-extrabold dark:border-night-line"><dt>Grand total</dt><dd>{inr(totals.grand_total)}</dd></div>
              </dl>
            ) : <p className="muted text-sm">Complete the line items to see totals.</p>}
            <p className="muted mt-3 text-xs">Totals are calculated with the same GST engine the server uses, and are checked again when you save.</p>
            <button className="btn-primary mt-4 w-full" disabled={busy || !!needsProfile}>{busy && <Spinner className="h-4 w-4" />}{editing ? "Save changes" : kind === "tax" ? "Save draft" : "Create proforma invoice"}</button>
            <Link to="/invoices" className="btn-secondary mt-2 w-full">Cancel</Link>
          </div>
        </aside>
      </div>
    </form>
  );
}
