import { useState, type FormEvent } from "react";
import { Briefcase, Pencil, Plus } from "lucide-react";
import { post, put, useFetch } from "../lib/api";
import { useToast } from "../lib/app";
import { BILLING, inr, toPaise, toRupees } from "../lib/format";
import { Badge, EmptyState, ErrorState, Modal, PageHeader, PageLoader, SelectInput, Spinner, TextArea, TextInput } from "../components/ui";

function ServiceModal({ service, onClose, onSaved }: { service?: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: service?.name ?? "", description: service?.description ?? "", default_price: toRupees(service?.default_price ?? 0), billing_type: service?.billing_type ?? "one_time", tax_rate: String(service?.tax_rate ?? 18), sac_code: service?.sac_code ?? "", is_active: service ? !!service.is_active : true });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const price = toPaise(f.default_price || "0"); const rate = Number(f.tax_rate);
    if (price === null) { toast.err(new Error("Default price must be a positive number")); return; }
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) { toast.err(new Error("Tax rate must be between 0 and 100")); return; }
    setBusy(true);
    const body = { name: f.name, description: f.description, default_price: price, billing_type: f.billing_type, tax_rate: rate, sac_code: f.sac_code, is_active: f.is_active };
    try { if (service) await put(`/services/${service.id}`, body); else await post("/services", body); toast.ok(service ? "Service updated" : "Service added"); onSaved(); onClose(); }
    catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <Modal title={service ? "Edit service" : "Add service"} onClose={onClose} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button form="svc-form" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}{service ? "Save changes" : "Add service"}</button></>}>
      <form id="svc-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <TextInput className="sm:col-span-2" label="Service name *" value={f.name} onChange={set("name")} required maxLength={100} />
        <TextArea className="sm:col-span-2" label="Description" value={f.description} onChange={set("description")} maxLength={500} />
        <TextInput label="Default price (₹)" inputMode="decimal" value={f.default_price} onChange={set("default_price")} hint="Clients can have their own price on their profile." />
        <SelectInput label="Billing type" value={f.billing_type} onChange={set("billing_type")}>{Object.entries(BILLING).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectInput>
        <TextInput label="GST rate (%)" inputMode="decimal" value={f.tax_rate} onChange={set("tax_rate")} hint="Confirm the correct rate for this service with your CA." />
        <TextInput label="SAC code" inputMode="numeric" value={f.sac_code} onChange={set("sac_code")} maxLength={8} placeholder="e.g. 998314" />
        <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Active — available when creating leads, projects and invoices</label>
      </form>
    </Modal>
  );
}

export default function Services() {
  const { data, loading, error, reload } = useFetch<{ services: any[] }>("/services");
  const [modal, setModal] = useState<any | "new" | null>(null);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Couldn’t load services"} onRetry={reload} />;
  return (
    <>
      <PageHeader title="Services & pricing" subtitle="Your catalogue. Changes apply to new leads, projects and invoices; existing invoices are never altered."
        actions={<button className="btn-primary" onClick={() => setModal("new")}><Plus className="h-4 w-4" />Add service</button>} />
      <div className="card overflow-hidden">
        {data.services.length === 0 ? <EmptyState icon={<Briefcase className="h-5 w-5" />} title="No services" /> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[820px]">
            <thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th">Service</th><th className="th">Billing</th><th className="th text-right">Default price</th><th className="th text-right">GST</th><th className="th">SAC</th><th className="th">Status</th><th className="th">Used in</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-surface-line dark:divide-night-line">{data.services.map((s) => (
              <tr key={s.id} className={s.is_active ? "" : "opacity-60"}>
                <td className="td"><p className="font-semibold">{s.name}</p><p className="muted max-w-xs truncate text-xs">{s.description}</p></td>
                <td className="td">{BILLING[s.billing_type]}</td><td className="td text-right">{s.default_price ? inr(s.default_price) : <span className="muted">Not set</span>}</td>
                <td className="td text-right">{s.tax_rate}%</td><td className="td font-mono text-xs">{s.sac_code ?? "—"}</td>
                <td className="td"><Badge value={s.is_active ? "active" : "inactive"} /></td><td className="td">{s.usage_count} record{s.usage_count === 1 ? "" : "s"}</td>
                <td className="td text-right"><button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setModal(s)}><Pencil className="h-3.5 w-3.5" />Edit</button></td>
              </tr>))}</tbody></table></div>
        )}
      </div>
      <p className="muted mt-3 text-xs">Services that are in use can’t be deleted. Mark them inactive to hide them from new records.</p>
      {modal && <ServiceModal service={modal === "new" ? undefined : modal} onClose={() => setModal(null)} onSaved={reload} />}
    </>
  );
}
