import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Archive, ArrowLeft, FileText, FolderKanban, Pencil, Receipt, RotateCcw, Wallet } from "lucide-react";
import { del, post, put, useFetch } from "../lib/api";
import { useAuth, useToast } from "../lib/app";
import { fmtDate, inr, titleCase, toPaise, toRupees } from "../lib/format";
import { Badge, ConfirmDialog, DetailRow, EmptyState, ErrorState, Modal, PageLoader, SelectInput, Spinner, Tabs, TextInput } from "../components/ui";
import Documents from "../components/Documents";
import ProjectForm from "../components/ProjectForm";
import { ActivityTimeline, FollowupSection } from "../components/Followups";
import ClientForm from "../components/ClientForm";

type Tab = "overview" | "projects" | "invoices" | "payments" | "followups" | "documents" | "activity";

const Table = ({ head, children }: { head: string[]; children: React.ReactNode }) => (
  <div className="overflow-x-auto"><table className="w-full min-w-[520px]"><thead className="border-b border-surface-line dark:border-night-line"><tr>{head.map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-surface-line dark:divide-night-line">{children}</tbody></table></div>
);

function PricingCard({ clientId }: { clientId: number }) {
  const toast = useToast();
  const prices = useFetch<{ prices: any[] }>(`/clients/${clientId}/prices`);
  const lookups = useFetch<any>("/lookups");
  const [edit, setEdit] = useState<any | "new" | null>(null);
  const [f, setF] = useState({ service_id: "", price: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const open = (row: any | "new") => { setEdit(row); setF(row === "new" ? { service_id: "", price: "", notes: "" } : { service_id: String(row.service_id), price: toRupees(row.price), notes: row.notes ?? "" }); };
  const save = async () => {
    const price = toPaise(f.price);
    if (!f.service_id || price === null) { toast.err(new Error("Choose a service and enter a valid price")); return; }
    setBusy(true);
    try { await put(`/clients/${clientId}/prices`, { service_id: Number(f.service_id), price, notes: f.notes }); toast.ok("Custom price saved"); setEdit(null); prices.reload(); } catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <section className="card p-5">
      <div className="mb-2 flex items-center justify-between"><div><h2 className="text-sm font-bold">Custom pricing</h2><p className="muted text-xs">Overrides the catalogue price for this client when invoicing.</p></div><button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => open("new")}>Add price</button></div>
      {!prices.data?.prices.length ? <p className="muted text-sm">No custom prices. This client pays catalogue prices.</p> : (
        <ul className="divide-y divide-surface-line dark:divide-night-line">{prices.data.prices.map((p) => (
          <li key={p.service_id} className="flex items-center justify-between gap-2 py-2"><div className="min-w-0"><p className="text-sm font-semibold">{p.service_name}</p><p className="muted text-xs">Catalogue {inr(p.default_price)}{p.notes ? ` · ${p.notes}` : ""}</p></div>
            <div className="flex items-center gap-1"><span className="text-sm font-bold">{inr(p.price)}</span><button className="btn-ghost px-2 py-1 text-xs" onClick={() => open(p)}>Edit</button>
              <button className="btn-ghost px-2 py-1 text-xs text-red-600 dark:text-red-400" onClick={async () => { try { await del(`/clients/${clientId}/prices/${p.service_id}`); toast.ok("Custom price removed"); prices.reload(); } catch (x) { toast.err(x); } }}>Remove</button></div></li>))}</ul>
      )}
      {edit && <Modal title="Custom price" onClose={() => setEdit(null)} footer={<><button className="btn-secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>{busy && <Spinner className="h-4 w-4" />}Save price</button></>}>
        <div className="space-y-3"><SelectInput label="Service" value={f.service_id} onChange={(e) => setF({ ...f, service_id: e.target.value })} disabled={edit !== "new"}><option value="">Select service</option>{lookups.data?.services.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectInput>
          <TextInput label="Price for this client (₹)" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /><TextInput label="Note (optional)" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={300} /></div></Modal>}
    </section>
  );
}

export default function ClientDetail() {
  const { id } = useParams();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const { data, loading, error, reload } = useFetch<any>(`/clients/${id}`);
  const [tab, setTab] = useState<Tab>("overview");
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [newProject, setNewProject] = useState(false);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Client not found"} onRetry={reload} />;
  const { client: c, projects, followups, activities, source_lead, invoices, proformas, payments, documents, services, outstanding_balance, financials_visible } = data;
  const archived = c.status === "archived";
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "overview", label: "Overview" }, { id: "projects", label: "Projects", count: projects.length },
    ...(financials_visible ? [{ id: "invoices" as Tab, label: "Invoices", count: invoices.length + proformas.length }, { id: "payments" as Tab, label: "Payments", count: payments.length }] : []),
    { id: "followups", label: "Follow-ups", count: followups.length },
    ...(financials_visible ? [{ id: "documents" as Tab, label: "Documents", count: documents.length }] : []),
    { id: "activity", label: "Activity" },
  ];

  return (
    <>
      <Link to="/clients" className="muted mb-3 inline-flex items-center gap-1.5 text-sm font-semibold hover:text-brand-600"><ArrowLeft className="h-4 w-4" />All clients</Link>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5"><h1 className="text-2xl font-extrabold tracking-tight">{c.name}</h1><Badge value={c.status} /></div>
          <p className="muted mt-0.5 text-sm">{c.business_name ?? "No business name"}{c.city ? ` · ${c.city}` : ""}</p>
        </div>
        {isAdmin && (
          <div className="flex gap-2">
            {!archived && <button className="btn-secondary" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit</button>}
            <button className="btn-secondary" onClick={() => setArchiving(true)}>{archived ? <><RotateCcw className="h-4 w-4" />Restore</> : <><Archive className="h-4 w-4" />Archive</>}</button>
          </div>
        )}
      </div>

      {financials_visible && (
        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          {[["Outstanding balance", inr(outstanding_balance), Wallet, outstanding_balance > 0 ? "text-red-600" : ""], ["Projects", String(projects.length), FolderKanban, ""], ["Invoices issued", String(invoices.filter((i: any) => i.status === "issued").length), Receipt, ""]].map(([l, v, I, cls]: any) => (
            <div key={l} className="card flex items-center gap-3 p-4"><span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/15"><I className="h-5 w-5" /></span><div><p className="muted text-xs font-semibold">{l}</p><p className={`text-xl font-extrabold ${cls}`}>{v}</p></div></div>
          ))}
        </div>
      )}

      <Tabs tabs={tabs} value={tab} onChange={setTab} />

      {tab === "overview" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="card p-5">
            <h2 className="mb-1 text-sm font-bold">Business details</h2>
            <dl className="divide-y divide-surface-line dark:divide-night-line">
              <DetailRow label="Contact person">{c.contact_person}</DetailRow>
              <DetailRow label="Phone">{c.phone && <a className="text-brand-600 hover:underline" href={`tel:${c.phone}`}>{c.phone}</a>}</DetailRow>
              <DetailRow label="Email">{c.email && <a className="text-brand-600 hover:underline" href={`mailto:${c.email}`}>{c.email}</a>}</DetailRow>
              <DetailRow label="Website">{c.website && <a className="text-brand-600 hover:underline" href={c.website} target="_blank" rel="noreferrer noopener">{c.website}</a>}</DetailRow>
              <DetailRow label="Category">{c.business_category}</DetailRow>
              <DetailRow label="Client type">{titleCase(c.client_type)}</DetailRow>
              {financials_visible && <>
                <DetailRow label="Billing address"><span className="whitespace-pre-wrap">{[c.billing_address, c.city, c.state, c.pin_code].filter(Boolean).join(", ")}</span></DetailRow>
                <DetailRow label="GSTIN">{c.gstin && <span className="font-mono">{c.gstin}</span>}</DetailRow>
              </>}
              <DetailRow label="Notes"><span className="whitespace-pre-wrap">{c.notes}</span></DetailRow>
            </dl>
          </section>
          <div className="space-y-5">
            {source_lead && (
              <section className="card p-5"><h2 className="mb-1 text-sm font-bold">Origin</h2>
                <p className="text-sm">Converted from lead <Link className="font-semibold text-brand-600 hover:underline" to={`/leads/${source_lead.id}`}>{source_lead.name}</Link> on {fmtDate(c.created_at)}. The lead’s activity and follow-ups are included in this client’s history.</p></section>
            )}
            {financials_visible && <PricingCard clientId={c.id} />}
            {financials_visible && (
              <section className="card p-5"><h2 className="mb-2 text-sm font-bold">Services purchased</h2>
                {services.length === 0 ? <p className="muted text-sm">None yet. Services appear here once they’re on a project or an issued invoice.</p> :
                  <div className="flex flex-wrap gap-2">{services.map((s: any) => <span key={s.id} className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">{s.name}</span>)}</div>}
              </section>
            )}
          </div>
        </div>
      )}

      {tab === "projects" && (
        <div className="card overflow-hidden">{isAdmin && !archived && <div className="flex justify-end border-b border-surface-line p-3 dark:border-night-line"><button className="btn-primary px-3 py-1.5" onClick={() => setNewProject(true)}>New project</button></div>}{projects.length === 0 ? <EmptyState icon={<FolderKanban className="h-5 w-5" />} title="No projects yet" hint="Projects for this client will be listed here." /> : (
          <Table head={["Project", "Service", "Status", "Payment", "Value", "Due"]}>{projects.map((p: any) => (
            <tr key={p.id}><td className="td font-semibold"><Link className="text-brand-600 hover:underline" to={`/projects/${p.id}`}>{p.name}</Link></td><td className="td">{p.service_name ?? "—"}</td><td className="td"><Badge value={p.status} /></td><td className="td"><Badge value={p.payment_status} /></td><td className="td">{inr(p.project_value)}</td><td className="td">{fmtDate(p.expected_completion_date)}</td></tr>
          ))}</Table>
        )}</div>
      )}

      {tab === "invoices" && financials_visible && (
        <div className="card overflow-hidden"><div className="flex justify-end gap-2 border-b border-surface-line p-3 dark:border-night-line"><Link className="btn-secondary px-3 py-1.5" to={`/invoices/proforma/new?client=${c.id}`}>New proforma</Link><Link className="btn-primary px-3 py-1.5" to={`/invoices/tax/new?client=${c.id}`}>New tax invoice</Link></div>{invoices.length + proformas.length === 0 ? <EmptyState icon={<Receipt className="h-5 w-5" />} title="No invoices yet" hint="Proforma and tax invoices for this client will be listed here." /> : (
          <Table head={["Number", "Type", "Date", "Status", "Total", "Balance"]}>
            {invoices.map((i: any) => <tr key={`t${i.id}`}><td className="td font-semibold"><Link className="text-brand-600 hover:underline" to={`/invoices/tax/${i.id}`}>{i.status === "draft" ? `Draft #${i.id}` : i.invoice_number}</Link></td><td className="td">Tax invoice</td><td className="td">{fmtDate(i.invoice_date)}</td><td className="td"><Badge value={i.status === "issued" ? i.payment_status : i.status} /></td><td className="td">{inr(i.grand_total)}</td><td className="td">{i.status === "issued" ? inr(i.balance) : "—"}</td></tr>)}
            {proformas.map((i: any) => <tr key={`p${i.id}`}><td className="td font-semibold"><Link className="text-brand-600 hover:underline" to={`/invoices/proforma/${i.id}`}>{i.invoice_number}</Link></td><td className="td">Proforma</td><td className="td">{fmtDate(i.issue_date)}</td><td className="td"><Badge value={i.status} /></td><td className="td">{inr(i.grand_total)}</td><td className="td">—</td></tr>)}
          </Table>
        )}</div>
      )}

      {tab === "payments" && financials_visible && (
        <div className="card overflow-hidden">{payments.length === 0 ? <EmptyState icon={<Wallet className="h-5 w-5" />} title="No payments yet" hint="Payments recorded against this client’s invoices will be listed here." /> : (
          <Table head={["Date", "Invoice", "Method", "Reference", "Amount"]}>{payments.map((p: any) => (
            <tr key={p.id}><td className="td">{fmtDate(p.payment_date)}</td><td className="td">{p.invoice_number ?? "Advance"}</td><td className="td">{titleCase(p.method)}</td><td className="td">{p.transaction_id ?? "—"}</td><td className="td font-semibold">{inr(p.amount)}</td></tr>
          ))}</Table>
        )}</div>
      )}

      {tab === "followups" && <FollowupSection target={{ kind: "client", id: c.id, label: c.name, contact_person: c.contact_person ?? c.name, company_name: c.business_name, phone: c.phone }} followups={followups} canAdd={!archived} onChange={reload} />}

      {tab === "documents" && financials_visible && <Documents entityType="client" entityId={c.id} documents={documents} canUpload canDelete={() => true} onChange={reload} />}

      {tab === "activity" && <ActivityTimeline activities={activities} noteBase={`/clients/${c.id}`} onAddNote={reload} />}

      {newProject && <ProjectForm clientId={c.id} onClose={() => setNewProject(false)} onSaved={() => { reload(); }} />}
      {editing && <ClientForm client={c} onClose={() => setEditing(false)} onSaved={reload} />}
      {archiving && <ConfirmDialog title={archived ? "Restore this client?" : "Archive this client?"} confirmLabel={archived ? "Restore client" : "Archive client"} danger={!archived}
        message={archived ? "The client will return to your active list." : "The client is hidden from active lists and can’t be edited or given new follow-ups. All history is kept, and you can restore them any time."}
        onClose={() => setArchiving(false)}
        onConfirm={async () => { try { await post(`/clients/${c.id}/${archived ? "restore" : "archive"}`); toast.ok(archived ? "Client restored" : "Client archived"); setArchiving(false); reload(); } catch (x) { toast.err(x); setArchiving(false); } }} />}
    </>
  );
}
