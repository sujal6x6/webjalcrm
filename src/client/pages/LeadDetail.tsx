import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRightCircle, Pencil, Trash2 } from "lucide-react";
import { del, post, put, useFetch } from "../lib/api";
import { useAuth, useToast } from "../lib/app";
import { INDIAN_STATES, LEAD_STATUSES, fmtDate, inr, titleCase } from "../lib/format";
import { Badge, ConfirmDialog, DetailRow, ErrorState, Modal, PageLoader, SelectInput, Spinner, TextArea, TextInput } from "../components/ui";
import { ActivityTimeline, FollowupSection } from "../components/Followups";
import LeadForm from "../components/LeadForm";

function ConvertModal({ lead, onClose, onDone }: { lead: any; onClose: () => void; onDone: (clientId: number) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ client_type: "business", contact_person: lead.name, billing_address: "", city: "", state: "", pin_code: "", gstin: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { const r = await post(`/leads/${lead.id}/convert`, f); toast.ok("Lead converted to client"); onDone(r.client_id); }
    catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={`Convert “${lead.name}” to a client`} onClose={onClose} footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button form="convert-form" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}Convert to client</button>
    </>}>
      <p className="muted mb-4 text-sm">The lead’s history stays on this record and is linked to the new client profile. Contact details are carried over; add billing details now or later.</p>
      <form id="convert-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <SelectInput label="Client type" value={f.client_type} onChange={set("client_type")}><option value="business">Business</option><option value="individual">Individual</option></SelectInput>
        <TextInput label="Contact person" value={f.contact_person} onChange={set("contact_person")} />
        <TextArea className="sm:col-span-2" label="Billing address" value={f.billing_address} onChange={set("billing_address")} maxLength={500} />
        <TextInput label="City" value={f.city} onChange={set("city")} />
        <SelectInput label="State" value={f.state} onChange={set("state")}><option value="">Select state</option>{INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}</SelectInput>
        <TextInput label="PIN code" inputMode="numeric" maxLength={6} value={f.pin_code} onChange={set("pin_code")} />
        <TextInput label="GSTIN (optional)" value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} maxLength={15} placeholder="15-character GSTIN" />
      </form>
    </Modal>
  );
}

export default function LeadDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const { data, loading, error, reload } = useFetch<any>(`/leads/${id}`);
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Lead not found"} onRetry={reload} />;
  const { lead, activities, followups, client } = data;
  const converted = lead.status === "converted";

  const changeStatus = async (status: string) => {
    try {
      await put(`/leads/${lead.id}`, { ...lead, estimated_budget: lead.estimated_budget, status, lost_reason: status === "lost" ? lead.lost_reason : null });
      toast.ok(`Status changed to ${titleCase(status)}`); reload();
    } catch (x) { toast.err(x); }
  };

  return (
    <>
      <Link to="/leads" className="muted mb-3 inline-flex items-center gap-1.5 text-sm font-semibold hover:text-brand-600"><ArrowLeft className="h-4 w-4" />All leads</Link>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5"><h1 className="text-2xl font-extrabold tracking-tight">{lead.name}</h1><Badge value={lead.status} /><Badge value={lead.priority} label={`${titleCase(lead.priority)} priority`} /></div>
          <p className="muted mt-0.5 text-sm">{lead.business_name ?? "No business name"}{lead.assigned_name ? ` · Assigned to ${lead.assigned_name}` : ""}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!converted && (
            <select className="input w-auto" value={lead.status} onChange={(e) => changeStatus(e.target.value)} aria-label="Change status">
              {LEAD_STATUSES.filter((s) => s !== "converted").map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
            </select>
          )}
          <button className="btn-secondary" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit</button>
          {isAdmin && !converted && <button className="btn-primary" onClick={() => setConverting(true)}><ArrowRightCircle className="h-4 w-4" />Convert to client</button>}
          {isAdmin && !converted && <button className="btn-ghost text-red-600 dark:text-red-400" onClick={() => setDeleting(true)} aria-label="Delete lead"><Trash2 className="h-4 w-4" /></button>}
        </div>
      </div>

      {converted && client && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <span>This lead was converted to a client on {fmtDate(lead.converted_at)}. Its full history is preserved here.</span>
          <Link to={`/clients/${client.id}`} className="font-bold text-emerald-700 hover:underline dark:text-emerald-300">Open client profile</Link>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-5">
        <div className="space-y-5 lg:col-span-3">
          <section className="card p-5">
            <h2 className="mb-1 text-sm font-bold">Lead details</h2>
            <dl className="divide-y divide-surface-line dark:divide-night-line">
              <DetailRow label="Phone">{lead.phone && <a className="text-brand-600 hover:underline" href={`tel:${lead.phone}`}>{lead.phone}</a>}</DetailRow>
              <DetailRow label="Email">{lead.email && <a className="text-brand-600 hover:underline" href={`mailto:${lead.email}`}>{lead.email}</a>}</DetailRow>
              <DetailRow label="Website">{lead.website && <a className="text-brand-600 hover:underline" href={lead.website} target="_blank" rel="noreferrer noopener">{lead.website}</a>}</DetailRow>
              <DetailRow label="Business category">{lead.business_category}</DetailRow>
              <DetailRow label="Lead source">{lead.source}</DetailRow>
              <DetailRow label="Interested service">{lead.service_name}</DetailRow>
              <DetailRow label="Estimated budget">{lead.estimated_budget != null ? inr(lead.estimated_budget) : ""}</DetailRow>
              <DetailRow label="Next follow-up">{lead.next_followup_date ? fmtDate(lead.next_followup_date) : ""}</DetailRow>
              {lead.status === "lost" && <DetailRow label="Reason lost">{lead.lost_reason}</DetailRow>}
              <DetailRow label="Notes"><span className="whitespace-pre-wrap">{lead.notes}</span></DetailRow>
              <DetailRow label="Created">{fmtDate(lead.created_at)}</DetailRow>
            </dl>
          </section>
          <FollowupSection target={{ kind: "lead", id: lead.id, label: lead.name, contact_person: lead.name, company_name: lead.business_name, phone: lead.phone }} followups={followups} canAdd={!converted} onChange={reload} />
        </div>
        <div className="lg:col-span-2"><ActivityTimeline activities={activities} noteBase={`/leads/${lead.id}`} onAddNote={reload} /></div>
      </div>

      {editing && <LeadForm lead={lead} onClose={() => setEditing(false)} onSaved={reload} />}
      {converting && <ConvertModal lead={lead} onClose={() => setConverting(false)} onDone={(cid) => nav(`/clients/${cid}`)} />}
      {deleting && <ConfirmDialog danger title="Delete this lead?" confirmLabel="Delete lead" message={<>“{lead.name}” and its notes and follow-ups will be permanently deleted. This cannot be undone.</>} onClose={() => setDeleting(false)}
        onConfirm={async () => { try { await del(`/leads/${lead.id}`); toast.ok("Lead deleted"); nav("/leads"); } catch (x) { toast.err(x); setDeleting(false); } }} />}
    </>
  );
}
