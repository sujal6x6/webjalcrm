import { useState, type FormEvent } from "react";
import { post, put, useFetch } from "../lib/api";
import { useToast } from "../lib/app";
import { INDIAN_STATES } from "../lib/format";
import { Modal, SelectInput, Spinner, TextArea, TextInput } from "./ui";

export default function ClientForm({ client, onClose, onSaved }: { client?: any; onClose: () => void; onSaved: (c: any) => void }) {
  const toast = useToast();
  const lookups = useFetch<any>("/lookups");
  const [f, setF] = useState({
    name: client?.name ?? "", business_name: client?.business_name ?? "", contact_person: client?.contact_person ?? "", phone: client?.phone ?? "",
    email: client?.email ?? "", website: client?.website ?? "", business_category: client?.business_category ?? "", billing_address: client?.billing_address ?? "",
    city: client?.city ?? "", state: client?.state ?? "", pin_code: client?.pin_code ?? "", gstin: client?.gstin ?? "",
    client_type: client?.client_type ?? "business", status: client?.status === "inactive" ? "inactive" : "active", notes: client?.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = client ? await put(`/clients/${client.id}`, f) : await post("/clients", f);
      toast.ok(client ? "Client updated" : "Client added"); onSaved(r.client); onClose();
    } catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={client ? "Edit client" : "Add client"} onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button form="client-form" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}{client ? "Save changes" : "Add client"}</button>
    </>}>
      <form id="client-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <TextInput label="Client name *" value={f.name} onChange={set("name")} required maxLength={120} />
        <TextInput label="Business name" value={f.business_name} onChange={set("business_name")} maxLength={160} />
        <TextInput label="Contact person" value={f.contact_person} onChange={set("contact_person")} maxLength={120} />
        <TextInput label="Phone" type="tel" value={f.phone} onChange={set("phone")} />
        <TextInput label="Email" type="email" value={f.email} onChange={set("email")} />
        <TextInput label="Website" value={f.website} onChange={set("website")} />
        <div>
          <TextInput label="Business category" list="client-categories" value={f.business_category} onChange={set("business_category")} />
          <datalist id="client-categories">{lookups.data?.categories.map((c: string) => <option key={c} value={c} />)}</datalist>
        </div>
        <SelectInput label="Client type" value={f.client_type} onChange={set("client_type")}><option value="business">Business</option><option value="individual">Individual</option></SelectInput>
        <TextArea className="sm:col-span-2" label="Billing address" value={f.billing_address} onChange={set("billing_address")} maxLength={500} />
        <TextInput label="City" value={f.city} onChange={set("city")} />
        <SelectInput label="State" value={f.state} onChange={set("state")}><option value="">Select state</option>{INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}</SelectInput>
        <TextInput label="PIN code" inputMode="numeric" maxLength={6} value={f.pin_code} onChange={set("pin_code")} />
        <TextInput label="GSTIN (optional)" value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} maxLength={15} hint="The first two digits set the GST state code." />
        <SelectInput label="Status" value={f.status} onChange={set("status")}><option value="active">Active</option><option value="inactive">Inactive</option></SelectInput>
        <TextArea className="sm:col-span-2" label="Notes" value={f.notes} onChange={set("notes")} maxLength={5000} />
      </form>
    </Modal>
  );
}
