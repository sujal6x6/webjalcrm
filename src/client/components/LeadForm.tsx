import { useState, type FormEvent } from "react";
import { post, put, useFetch } from "../lib/api";
import { useAuth, useToast } from "../lib/app";
import { LEAD_STATUSES, PRIORITIES, titleCase, toPaise, toRupees } from "../lib/format";
import { Modal, SelectInput, Spinner, TextArea, TextInput } from "./ui";

export default function LeadForm({ lead, onClose, onSaved }: { lead?: any; onClose: () => void; onSaved: (lead: any) => void }) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const lookups = useFetch<any>("/lookups");
  const converted = lead?.status === "converted";
  const [f, setF] = useState({
    name: lead?.name ?? "", business_name: lead?.business_name ?? "", phone: lead?.phone ?? "", email: lead?.email ?? "", website: lead?.website ?? "",
    business_category: lead?.business_category ?? "", source: lead?.source ?? "", service_id: lead?.service_id ? String(lead.service_id) : "",
    estimated_budget: toRupees(lead?.estimated_budget), priority: lead?.priority ?? "medium", status: lead?.status ?? "new",
    assigned_to: lead?.assigned_to ? String(lead.assigned_to) : "", next_followup_date: lead?.next_followup_date ?? "", notes: lead?.notes ?? "", lost_reason: lead?.lost_reason ?? "",
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const budget = toPaise(f.estimated_budget);
    if (f.estimated_budget.trim() && budget === null) { toast.err(new Error("Estimated budget must be a positive number")); return; }
    setBusy(true);
    const body = { ...f, service_id: f.service_id ? Number(f.service_id) : null, assigned_to: f.assigned_to ? Number(f.assigned_to) : null, estimated_budget: budget, next_followup_date: f.next_followup_date || null };
    try {
      const r = lead ? await put(`/leads/${lead.id}`, body) : await post("/leads", body);
      toast.ok(lead ? "Lead updated" : "Lead added"); onSaved(r.lead); onClose();
    } catch (x) { toast.err(x); } finally { setBusy(false); }
  };

  return (
    <Modal wide title={lead ? "Edit lead" : "Add lead"} onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button form="lead-form" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}{lead ? "Save changes" : "Add lead"}</button>
    </>}>
      <form id="lead-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <TextInput label="Lead name *" value={f.name} onChange={set("name")} required maxLength={120} />
        <TextInput label="Business name" value={f.business_name} onChange={set("business_name")} maxLength={160} />
        <TextInput label="Phone" type="tel" value={f.phone} onChange={set("phone")} placeholder="+91 98765 43210" />
        <TextInput label="Email" type="email" value={f.email} onChange={set("email")} />
        <TextInput label="Website" value={f.website} onChange={set("website")} placeholder="example.com" />
        <div>
          <TextInput label="Business category" list="categories" value={f.business_category} onChange={set("business_category")} maxLength={100} />
          <datalist id="categories">{lookups.data?.categories.map((c: string) => <option key={c} value={c} />)}</datalist>
        </div>
        <SelectInput label="Lead source" value={f.source} onChange={set("source")}>
          <option value="">Not specified</option>{lookups.data?.sources.map((s: string) => <option key={s}>{s}</option>)}
        </SelectInput>
        <SelectInput label="Interested service" value={f.service_id} onChange={set("service_id")}>
          <option value="">Not specified</option>{lookups.data?.services.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </SelectInput>
        <TextInput label="Estimated budget (₹)" inputMode="decimal" value={f.estimated_budget} onChange={set("estimated_budget")} placeholder="50000" />
        <SelectInput label="Priority" value={f.priority} onChange={set("priority")}>{PRIORITIES.map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}</SelectInput>
        <SelectInput label="Status" value={f.status} onChange={set("status")} disabled={converted}>
          {LEAD_STATUSES.filter((s) => s !== "converted" || converted).map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
        </SelectInput>
        {isAdmin ? (
          <SelectInput label="Assigned employee" value={f.assigned_to} onChange={set("assigned_to")}>
            <option value="">Unassigned</option>{lookups.data?.employees.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </SelectInput>
        ) : <div />}
        <TextInput label="Next follow-up date" type="date" value={f.next_followup_date} onChange={set("next_followup_date")} hint="Creates a linked follow-up you can see on the calendar." />
        {f.status === "lost" && <TextInput label="Reason lost" value={f.lost_reason} onChange={set("lost_reason")} maxLength={500} />}
        <TextArea className="sm:col-span-2" label="Notes" value={f.notes} onChange={set("notes")} maxLength={5000} />
      </form>
    </Modal>
  );
}
