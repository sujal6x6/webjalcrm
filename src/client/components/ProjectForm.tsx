import { useEffect, useState, type FormEvent } from "react";
import { get, post, put, useFetch } from "../lib/api";
import { useToast } from "../lib/app";
import { PROJECT_STATUSES, titleCase, toPaise, toRupees } from "../lib/format";
import { Modal, SelectInput, Spinner, TextArea, TextInput, useDebounced } from "./ui";

export default function ProjectForm({ project, clientId, onClose, onSaved }: { project?: any; clientId?: number; onClose: () => void; onSaved: (p: any) => void }) {
  const toast = useToast();
  const lookups = useFetch<any>("/lookups");
  const [f, setF] = useState({
    name: project?.name ?? "", client_id: String(project?.client_id ?? clientId ?? ""), service_id: project?.service_id ? String(project.service_id) : "",
    project_value: toRupees(project?.project_value), start_date: project?.start_date ?? "", expected_completion_date: project?.expected_completion_date ?? "",
    status: project?.status ?? "not_started", payment_status: project?.payment_status ?? "unpaid", assigned_to: project?.assigned_to ? String(project.assigned_to) : "",
    description: project?.description ?? "", internal_notes: project?.internal_notes ?? "",
  });
  const [clientQ, setClientQ] = useState(project ? "" : "");
  const dq = useDebounced(clientQ.trim());
  const [clients, setClients] = useState<any[]>([]);
  useEffect(() => { get(`/clients?status=active&pageSize=50${dq ? `&q=${encodeURIComponent(dq)}` : ""}`).then((r) => setClients(r.clients)).catch(() => {}); }, [dq]);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  const options = project && !clients.some((c) => c.id === project.client_id) ? [{ id: project.client_id, name: project.client_name }, ...clients] : clients;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.client_id) { toast.err(new Error("Choose a client for this project")); return; }
    const value = toPaise(f.project_value);
    if (f.project_value.trim() && value === null) { toast.err(new Error("Project value must be a positive number")); return; }
    setBusy(true);
    const body = { ...f, client_id: Number(f.client_id), service_id: f.service_id ? Number(f.service_id) : null, assigned_to: f.assigned_to ? Number(f.assigned_to) : null, project_value: value ?? 0, start_date: f.start_date || null, expected_completion_date: f.expected_completion_date || null };
    try { const r = project ? await put(`/projects/${project.id}`, body) : await post("/projects", body); toast.ok(project ? "Project updated" : "Project created"); onSaved(r.project); onClose(); }
    catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={project ? "Edit project" : "New project"} onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button form="project-form" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}{project ? "Save changes" : "Create project"}</button>
    </>}>
      <form id="project-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <TextInput className="sm:col-span-2" label="Project name *" value={f.name} onChange={set("name")} required maxLength={150} />
        <div>
          <TextInput label="Find client" value={clientQ} onChange={(e) => setClientQ(e.target.value)} placeholder="Type to search clients…" disabled={!!clientId} />
          <select className="input mt-1.5" value={f.client_id} onChange={set("client_id")} aria-label="Client" required disabled={!!clientId}>
            <option value="">Select client *</option>{options.map((c) => <option key={c.id} value={c.id}>{c.name}{c.business_name ? ` — ${c.business_name}` : ""}</option>)}
          </select>
        </div>
        <div className="space-y-3">
          <SelectInput label="Service type" value={f.service_id} onChange={set("service_id")}><option value="">Not specified</option>{lookups.data?.services.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectInput>
          <TextInput label="Project value (₹)" inputMode="decimal" value={f.project_value} onChange={set("project_value")} placeholder="80000" />
        </div>
        <TextInput label="Start date" type="date" value={f.start_date} onChange={set("start_date")} />
        <TextInput label="Expected completion" type="date" value={f.expected_completion_date} onChange={set("expected_completion_date")} min={f.start_date || undefined} />
        <SelectInput label="Project status" value={f.status} onChange={set("status")}>{PROJECT_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</SelectInput>
        <SelectInput label="Payment status" value={f.payment_status} onChange={set("payment_status")}><option value="unpaid">Unpaid</option><option value="partial">Partially paid</option><option value="paid">Paid</option></SelectInput>
        <SelectInput className="sm:col-span-2" label="Assigned employee" value={f.assigned_to} onChange={set("assigned_to")}><option value="">Unassigned</option>{lookups.data?.employees.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</SelectInput>
        <TextArea className="sm:col-span-2" label="Project description" value={f.description} onChange={set("description")} maxLength={5000} />
        <TextArea className="sm:col-span-2" label="Internal notes" value={f.internal_notes} onChange={set("internal_notes")} maxLength={5000} />
      </form>
    </Modal>
  );
}
