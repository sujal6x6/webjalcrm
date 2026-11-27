import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ListTodo, Pencil, Plus, Receipt, Trash2 } from "lucide-react";
import { del, post, put, useFetch } from "../lib/api";
import { useAuth, useToast } from "../lib/app";
import { PROJECT_STATUSES, fmtDate, inr, titleCase, todayStr } from "../lib/format";
import { Badge, ConfirmDialog, DetailRow, EmptyState, ErrorState, Modal, PageLoader, SelectInput, Spinner, TextArea, TextInput } from "../components/ui";
import { ActivityTimeline } from "../components/Followups";
import Documents from "../components/Documents";
import ProjectForm from "../components/ProjectForm";
import { Progress } from "./Projects";

function TaskModal({ projectId, task, onClose, onSaved }: { projectId: number; task?: any; onClose: () => void; onSaved: () => void }) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const lookups = useFetch<any>("/lookups");
  const [f, setF] = useState({ title: task?.title ?? "", description: task?.description ?? "", status: task?.status ?? "todo", assigned_to: task?.assigned_to ? String(task.assigned_to) : "", due_date: task?.due_date ?? "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    const body = { ...f, assigned_to: f.assigned_to ? Number(f.assigned_to) : null, due_date: f.due_date || null };
    try { if (task) await put(`/projects/${projectId}/tasks/${task.id}`, body); else await post(`/projects/${projectId}/tasks`, body); toast.ok(task ? "Task updated" : "Task added"); onSaved(); onClose(); }
    catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <Modal title={task ? "Edit task" : "Add task"} onClose={onClose} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button form="task-form" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}{task ? "Save task" : "Add task"}</button></>}>
      <form id="task-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <TextInput className="sm:col-span-2" label="Task *" value={f.title} onChange={set("title")} required maxLength={150} />
        <SelectInput label="Status" value={f.status} onChange={set("status")}><option value="todo">To do</option><option value="in_progress">In progress</option><option value="done">Done</option></SelectInput>
        <TextInput label="Due date" type="date" value={f.due_date} onChange={set("due_date")} />
        {isAdmin && <SelectInput className="sm:col-span-2" label="Assigned to" value={f.assigned_to} onChange={set("assigned_to")}><option value="">Unassigned</option>{lookups.data?.employees.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</SelectInput>}
        <TextArea className="sm:col-span-2" label="Description" value={f.description} onChange={set("description")} maxLength={2000} />
      </form>
    </Modal>
  );
}

function StatusNotesModal({ project, onClose, onSaved }: { project: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState(project.status); const [notes, setNotes] = useState(project.internal_notes ?? ""); const [busy, setBusy] = useState(false);
  return (
    <Modal title="Update status & notes" onClose={onClose} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={busy} onClick={async () => { setBusy(true); try { await put(`/projects/${project.id}`, { status, internal_notes: notes }); toast.ok("Project updated"); onSaved(); onClose(); } catch (x) { toast.err(x); } finally { setBusy(false); } }}>{busy && <Spinner className="h-4 w-4" />}Save</button></>}>
      <div className="space-y-3"><SelectInput label="Project status" value={status} onChange={(e) => setStatus(e.target.value)}>{PROJECT_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</SelectInput>
        <TextArea label="Internal notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} /></div>
    </Modal>
  );
}

export default function ProjectDetail() {
  const { id } = useParams();
  const toast = useToast();
  const { user, isAdmin } = useAuth();
  const { data, loading, error, reload } = useFetch<any>(`/projects/${id}`);
  const [editing, setEditing] = useState(false); const [statusModal, setStatusModal] = useState(false);
  const [task, setTask] = useState<any | "new" | null>(null); const [delTask, setDelTask] = useState<any>(null);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Project not found"} onRetry={reload} />;
  const { project: p, tasks, documents, activities, client, invoices, paid_amount } = data;
  const late = p.expected_completion_date && p.expected_completion_date < todayStr() && p.status !== "completed";
  const toggle = async (t: any) => {
    try { await put(`/projects/${p.id}/tasks/${t.id}`, { title: t.title, description: t.description, assigned_to: t.assigned_to, due_date: t.due_date, status: t.status === "done" ? "todo" : "done" }); reload(); } catch (x) { toast.err(x); }
  };
  return (
    <>
      <Link to="/projects" className="muted mb-3 inline-flex items-center gap-1.5 text-sm font-semibold hover:text-brand-600"><ArrowLeft className="h-4 w-4" />All projects</Link>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5"><h1 className="text-2xl font-extrabold tracking-tight">{p.name}</h1><Badge value={p.status} />{isAdmin && <Badge value={p.payment_status} label={`Payment: ${titleCase(p.payment_status)}`} />}</div>
          <p className="muted mt-0.5 text-sm">{isAdmin ? <Link className="font-semibold text-brand-600 hover:underline" to={`/clients/${p.client_id}`}>{p.client_name}</Link> : p.client_name}{p.service_name ? ` · ${p.service_name}` : ""}</p>
          <div className="mt-2"><Progress value={p.progress} /></div>
        </div>
        <div className="flex gap-2">
          {isAdmin ? <button className="btn-secondary" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit project</button> : <button className="btn-secondary" onClick={() => setStatusModal(true)}><Pencil className="h-4 w-4" />Update status &amp; notes</button>}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <div className="space-y-5 lg:col-span-3">
          <section className="card p-5">
            <h2 className="mb-1 text-sm font-bold">Project details</h2>
            <dl className="divide-y divide-surface-line dark:divide-night-line">
              {isAdmin && <DetailRow label="Project value">{inr(p.project_value)}{paid_amount != null && <span className="muted"> · {inr(paid_amount)} received</span>}</DetailRow>}
              <DetailRow label="Start date">{p.start_date ? fmtDate(p.start_date) : ""}</DetailRow>
              <DetailRow label="Expected completion"><span className={late ? "font-semibold text-red-600" : ""}>{p.expected_completion_date ? fmtDate(p.expected_completion_date) : ""}{late ? " (past deadline)" : ""}</span></DetailRow>
              {p.completed_at && <DetailRow label="Completed">{fmtDate(p.completed_at)}</DetailRow>}
              <DetailRow label="Assigned to">{p.assigned_name}</DetailRow>
              <DetailRow label="Description"><span className="whitespace-pre-wrap">{p.description}</span></DetailRow>
              <DetailRow label="Internal notes"><span className="whitespace-pre-wrap">{p.internal_notes}</span></DetailRow>
            </dl>
          </section>

          <section className="card p-5">
            <div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-bold">Tasks</h2><p className="muted text-xs">{tasks.length ? `${p.task_done} of ${p.task_total} done — progress follows completed tasks.` : "Break the project into tasks to track progress automatically."}</p></div>
              <button className="btn-secondary" onClick={() => setTask("new")}><Plus className="h-4 w-4" />Add task</button></div>
            {tasks.length === 0 ? <EmptyState icon={<ListTodo className="h-5 w-5" />} title="No tasks yet" hint="Add the first task for this project." /> : (
              <ul className="divide-y divide-surface-line dark:divide-night-line">{tasks.map((t: any) => (
                <li key={t.id} className="flex items-start gap-3 py-2.5">
                  <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-brand-600" checked={t.status === "done"} onChange={() => toggle(t)} aria-label={`Mark “${t.title}” ${t.status === "done" ? "not done" : "done"}`} />
                  <div className="min-w-0 flex-1"><p className={`text-sm font-semibold ${t.status === "done" ? "muted line-through" : ""}`}>{t.title}</p>
                    <p className="muted text-xs">{t.assigned_name ?? "Unassigned"}{t.due_date ? ` · due ${fmtDate(t.due_date)}` : ""}</p></div>
                  <Badge value={t.status} label={t.status === "todo" ? "To do" : undefined} />
                  <div className="flex"><button className="btn-ghost p-1.5" onClick={() => setTask(t)} aria-label={`Edit ${t.title}`}><Pencil className="h-3.5 w-3.5" /></button><button className="btn-ghost p-1.5 text-red-600 dark:text-red-400" onClick={() => setDelTask(t)} aria-label={`Delete ${t.title}`}><Trash2 className="h-3.5 w-3.5" /></button></div>
                </li>))}</ul>
            )}
          </section>

          <Documents entityType="project" entityId={p.id} documents={documents} canUpload onChange={reload} canDelete={(d) => isAdmin || d.uploaded_by === user?.id} />
        </div>

        <div className="space-y-5 lg:col-span-2">
          {client && (
            <section className="card p-5"><h2 className="mb-1 text-sm font-bold">Client</h2>
              <dl className="divide-y divide-surface-line dark:divide-night-line">
                <DetailRow label="Name">{isAdmin ? <Link className="font-semibold text-brand-600 hover:underline" to={`/clients/${client.id}`}>{client.name}</Link> : client.name}</DetailRow>
                <DetailRow label="Business">{client.business_name}</DetailRow><DetailRow label="Contact">{client.contact_person}</DetailRow>
                <DetailRow label="Phone">{client.phone && <a className="text-brand-600 hover:underline" href={`tel:${client.phone}`}>{client.phone}</a>}</DetailRow>
                <DetailRow label="Email">{client.email && <a className="text-brand-600 hover:underline" href={`mailto:${client.email}`}>{client.email}</a>}</DetailRow>
                {isAdmin && <DetailRow label="Location">{[client.city, client.state].filter(Boolean).join(", ")}</DetailRow>}
                {isAdmin && <DetailRow label="GSTIN">{client.gstin && <span className="font-mono">{client.gstin}</span>}</DetailRow>}
              </dl></section>
          )}
          {isAdmin && (
            <section className="card p-5"><h2 className="mb-3 text-sm font-bold">Invoices</h2>
              {invoices.length === 0 ? <EmptyState icon={<Receipt className="h-5 w-5" />} title="No invoices linked" hint="Tax invoices raised against this project will be listed here." /> : (
                <ul className="divide-y divide-surface-line dark:divide-night-line">{invoices.map((i: any) => <li key={i.id} className="flex items-center justify-between py-2.5"><div><p className="text-sm font-semibold">{i.invoice_number}</p><p className="muted text-xs">{fmtDate(i.invoice_date)}</p></div><div className="text-right"><p className="text-sm font-bold">{inr(i.grand_total)}</p><Badge value={i.status === "issued" ? i.payment_status : i.status} /></div></li>)}</ul>
              )}</section>
          )}
          <ActivityTimeline activities={activities} noteBase={`/projects/${p.id}`} onAddNote={reload} />
        </div>
      </div>

      {editing && <ProjectForm project={p} onClose={() => setEditing(false)} onSaved={reload} />}
      {statusModal && <StatusNotesModal project={p} onClose={() => setStatusModal(false)} onSaved={reload} />}
      {task && <TaskModal projectId={p.id} task={task === "new" ? undefined : task} onClose={() => setTask(null)} onSaved={reload} />}
      {delTask && <ConfirmDialog danger title="Delete this task?" confirmLabel="Delete task" message={<>“{delTask.title}” will be removed and project progress recalculated.</>} onClose={() => setDelTask(null)}
        onConfirm={async () => { try { await del(`/projects/${p.id}/tasks/${delTask.id}`); toast.ok("Task deleted"); setDelTask(null); reload(); } catch (x) { toast.err(x); setDelTask(null); } }} />}
    </>
  );
}
