import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { CalendarClock, Check, Pencil, Phone, Plus, Search, X } from "lucide-react";
import { get, patch, post, put, useFetch } from "../lib/api";
import { useAuth, useToast } from "../lib/app";
import { FOLLOWUP_TYPES, PRIORITIES, REMINDERS, addDaysStr, fmtDate, fmtTime, titleCase, todayStr } from "../lib/format";
import { Badge, ConfirmDialog, EmptyState, Modal, SelectInput, Spinner, TextArea, TextInput, useDebounced } from "./ui";

export interface Target { kind: "lead" | "client"; id: number; label: string; contact_person?: string | null; company_name?: string | null; phone?: string | null }

// ───────────── Pick a lead or client ─────────────
function TargetPicker({ onPick }: { onPick: (t: Target) => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 250);
  const [res, setRes] = useState<{ leads: any[]; clients: any[] } | null>(null);
  useEffect(() => {
    if (dq.length < 2) { setRes(null); return; }
    let live = true;
    get(`/search?q=${encodeURIComponent(dq)}`).then((r) => live && setRes(r)).catch(() => live && setRes(null));
    return () => { live = false; };
  }, [dq]);
  const pick = async (kind: "lead" | "client", row: any) => {
    const d = await get(`/${kind}s/${row.id}`);
    const x = d[kind];
    onPick({ kind, id: x.id, label: x.name, contact_person: kind === "client" ? x.contact_person ?? x.name : x.name, company_name: x.business_name, phone: x.phone });
  };
  const leads = res?.leads.filter((l) => l.status !== "converted") ?? [];
  const clients = res?.clients.filter((c) => c.status !== "archived") ?? [];
  return (
    <div>
      <label className="label" htmlFor="target-q">Lead or client *</label>
      <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
        <input id="target-q" className="input pl-9" placeholder="Search by name, business, phone or email…" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" /></div>
      {res && (
        <div className="card mt-1.5 max-h-52 overflow-y-auto p-1">
          {!leads.length && !clients.length && <p className="muted p-3 text-sm">No open leads or active clients match.</p>}
          {leads.map((l) => <button type="button" key={`l${l.id}`} onClick={() => pick("lead", l)} className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left hover:bg-surface-alt dark:hover:bg-night-700"><span><span className="block text-sm font-semibold">{l.name}</span><span className="muted text-xs">{l.business_name ?? "—"}</span></span><Badge value="new" label="Lead" /></button>)}
          {clients.map((c) => <button type="button" key={`c${c.id}`} onClick={() => pick("client", c)} className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left hover:bg-surface-alt dark:hover:bg-night-700"><span><span className="block text-sm font-semibold">{c.name}</span><span className="muted text-xs">{c.business_name ?? "—"}</span></span><Badge value="converted" label="Client" /></button>)}
        </div>
      )}
    </div>
  );
}

// ───────────── Create / edit ─────────────
export function FollowupEditor({ followup, target: presetTarget, defaults, onClose, onSaved }: {
  followup?: any; target?: Target; defaults?: { date?: string; time?: string }; onClose: () => void; onSaved: () => void;
}) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const lookups = useFetch<any>("/lookups");
  const settings = useFetch<any>("/settings/followups");
  const [target, setTarget] = useState<Target | null>(presetTarget ?? null);
  const editing = !!followup;
  const [f, setF] = useState({
    title: followup?.title ?? "", description: followup?.description ?? "", due_date: followup?.due_date ?? defaults?.date ?? todayStr(), due_time: followup?.due_time ?? defaults?.time ?? "",
    type: followup?.type ?? "phone_call", priority: followup?.priority ?? "medium", assigned_to: followup?.assigned_to ? String(followup.assigned_to) : "",
    reminder_minutes: followup?.reminder_minutes ? String(followup.reminder_minutes) : "", notes: followup?.notes ?? "",
    contact_person: followup?.contact_person ?? presetTarget?.contact_person ?? "", company_name: followup?.company_name ?? presetTarget?.company_name ?? "", phone: followup?.phone ?? presetTarget?.phone ?? "",
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  const reminder = f.reminder_minutes || String(settings.data?.default_reminder_minutes ?? 30);
  useEffect(() => { if (target && !editing && !presetTarget) setF((x) => ({ ...x, contact_person: target.contact_person ?? "", company_name: target.company_name ?? "", phone: target.phone ?? "" })); }, [target]); // eslint-disable-line

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target && !editing) { toast.err(new Error("Choose the lead or client this follow-up is for")); return; }
    setBusy(true);
    const body: any = {
      title: f.title, description: f.description, due_date: f.due_date, due_time: f.due_time || null, type: f.type, priority: f.priority,
      assigned_to: f.assigned_to ? Number(f.assigned_to) : null, reminder_minutes: Number(reminder), notes: f.notes,
      contact_person: f.contact_person, company_name: f.company_name, phone: f.phone,
    };
    try {
      if (editing) await put(`/followups/${followup.id}`, body);
      else await post("/followups", { ...body, [target!.kind === "lead" ? "lead_id" : "client_id"]: target!.id });
      toast.ok(editing ? "Follow-up updated" : "Follow-up scheduled"); onSaved(); onClose();
    } catch (x) { toast.err(x); } finally { setBusy(false); }
  };

  return (
    <Modal wide title={editing ? "Edit follow-up" : "Add follow-up"} onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button form="fu-form" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}{editing ? "Save changes" : "Schedule follow-up"}</button>
    </>}>
      <form id="fu-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          {target || editing ? (
            <div className="flex items-center justify-between rounded-lg bg-brand-50 px-3 py-2 dark:bg-brand-500/15">
              <p className="text-sm"><span className="muted text-xs font-semibold">{(target?.kind ?? (followup.lead_id ? "lead" : "client")) === "lead" ? "Lead" : "Client"}: </span><span className="font-bold">{target?.label ?? followup.lead_name ?? followup.client_name}</span></p>
              {!editing && !presetTarget && <button type="button" className="btn-ghost p-1" onClick={() => setTarget(null)} aria-label="Change lead or client"><X className="h-4 w-4" /></button>}
            </div>
          ) : <TargetPicker onPick={setTarget} />}
        </div>
        <TextInput label="Contact person" value={f.contact_person} onChange={set("contact_person")} maxLength={120} />
        <TextInput label="Company name" value={f.company_name} onChange={set("company_name")} maxLength={160} />
        <TextInput label="Phone number" type="tel" value={f.phone} onChange={set("phone")} />
        <TextInput label="Follow-up title *" value={f.title} onChange={set("title")} required maxLength={150} placeholder="e.g. Discuss proposal" />
        <TextInput label="Date *" type="date" value={f.due_date} onChange={set("due_date")} required />
        <TextInput label="Time" type="time" value={f.due_time} onChange={set("due_time")} hint={f.due_time ? undefined : "No time set: reminders go out at the default reminder time."} />
        <SelectInput label="Follow-up type" value={f.type} onChange={set("type")}>{FOLLOWUP_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</SelectInput>
        <SelectInput label="Priority" value={f.priority} onChange={set("priority")}>{PRIORITIES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</SelectInput>
        <SelectInput label="Reminder" value={reminder} onChange={set("reminder_minutes")}>{REMINDERS.map(([m, l]) => <option key={m} value={m}>{l}</option>)}</SelectInput>
        {isAdmin ? (
          <SelectInput label="Assigned employee" value={f.assigned_to} onChange={set("assigned_to")}>
            <option value="">{editing ? "Keep current" : "Me"}</option>{lookups.data?.employees.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </SelectInput>
        ) : <div />}
        <TextArea className="sm:col-span-2" label="Description" value={f.description} onChange={set("description")} maxLength={2000} />
        <TextArea className="sm:col-span-2" label="Additional notes" value={f.notes} onChange={set("notes")} maxLength={2000} />
      </form>
    </Modal>
  );
}

// ───────────── Detail + actions ─────────────
export function FollowupDetailModal({ followup: f, onClose, onChanged }: { followup: any; onClose: () => void; onChanged: () => void }) {
  const { user, isAdmin } = useAuth();
  const toast = useToast();
  const open = ["scheduled", "pending", "rescheduled"].includes(f.status);
  const mine = isAdmin || f.assigned_to === user?.id;
  const [mode, setMode] = useState<"view" | "complete" | "reschedule" | "edit" | "cancel">("view");
  const [outcome, setOutcome] = useState("");
  const [makeNext, setMakeNext] = useState(false);
  const [next, setNext] = useState({ title: `Follow up: ${f.title}`, due_date: addDaysStr(todayStr(), 7), due_time: f.due_time ?? "", type: f.type });
  const [rs, setRs] = useState({ due_date: f.due_date, due_time: f.due_time ?? "" });
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<any>, ok: string) => { setBusy(true); try { await fn(); toast.ok(ok); onChanged(); onClose(); } catch (x) { toast.err(x); } finally { setBusy(false); } };
  const who = f.lead_id ? { to: `/leads/${f.lead_id}`, name: f.lead_name, kind: "Lead" } : { to: `/clients/${f.client_id}`, name: f.client_name, kind: "Client" };

  if (mode === "edit") return <FollowupEditor followup={f} onClose={() => setMode("view")} onSaved={() => { onChanged(); onClose(); }} />;
  if (mode === "cancel") return <ConfirmDialog danger title="Cancel this follow-up?" confirmLabel="Cancel follow-up" message="It stays in the history as cancelled and no reminder will be sent." onClose={() => setMode("view")} onConfirm={async () => { await run(() => post(`/followups/${f.id}/cancel`, {}), "Follow-up cancelled"); }} />;

  return (
    <Modal title="Follow-up" onClose={onClose} footer={mode === "view" && open && mine ? <>
      <button className="btn-ghost text-red-600 dark:text-red-400" onClick={() => setMode("cancel")}>Cancel follow-up</button>
      <button className="btn-secondary" onClick={() => setMode("edit")}><Pencil className="h-4 w-4" />Edit</button>
      <button className="btn-secondary" onClick={() => setMode("reschedule")}><CalendarClock className="h-4 w-4" />Reschedule</button>
      <button className="btn-primary" onClick={() => setMode("complete")}><Check className="h-4 w-4" />Complete</button>
    </> : undefined}>
      <div className="mb-3 flex flex-wrap items-center gap-2"><h3 className="text-base font-bold">{f.title}</h3><Badge value={f.display_status ?? f.status} /><Badge value={f.priority} /></div>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        <div><dt className="muted text-xs font-semibold">When</dt><dd>{fmtDate(f.due_date)} {fmtTime(f.due_time) || "(no time)"}</dd></div>
        <div><dt className="muted text-xs font-semibold">Type</dt><dd>{titleCase(f.type)}</dd></div>
        <div><dt className="muted text-xs font-semibold">{who.kind}</dt><dd><Link className="font-semibold text-brand-600 hover:underline" to={who.to} onClick={onClose}>{who.name}</Link></dd></div>
        <div><dt className="muted text-xs font-semibold">Contact</dt><dd>{f.contact_person ?? "—"}{f.company_name ? ` · ${f.company_name}` : ""}</dd></div>
        <div><dt className="muted text-xs font-semibold">Phone</dt><dd>{f.phone ? <a className="inline-flex items-center gap-1 text-brand-600 hover:underline" href={`tel:${f.phone}`}><Phone className="h-3.5 w-3.5" />{f.phone}</a> : "—"}</dd></div>
        <div><dt className="muted text-xs font-semibold">Assigned to</dt><dd>{f.assigned_name ?? "—"}</dd></div>
        <div><dt className="muted text-xs font-semibold">Reminder</dt><dd>{f.reminder_minutes ? REMINDERS.find(([m]) => m === f.reminder_minutes)?.[1] ?? `${f.reminder_minutes} min before` : "None"}</dd></div>
      </dl>
      {f.description && <p className="mt-3 whitespace-pre-wrap text-sm">{f.description}</p>}
      {f.notes && <p className="muted mt-2 whitespace-pre-wrap text-sm">{f.notes}</p>}
      {f.outcome && <div className="mt-3 rounded-lg bg-surface-alt p-3 text-sm dark:bg-night-700"><p className="muted mb-1 text-xs font-semibold">{f.status === "cancelled" ? "Cancellation reason" : "Outcome"}</p><p className="whitespace-pre-wrap">{f.outcome}</p></div>}

      {mode === "reschedule" && (
        <form className="mt-4 space-y-3 border-t border-surface-line pt-4 dark:border-night-line" onSubmit={(e) => { e.preventDefault(); run(() => patch(`/followups/${f.id}/reschedule`, { due_date: rs.due_date, due_time: rs.due_time || null }), "Follow-up rescheduled"); }}>
          <div className="grid grid-cols-2 gap-3"><TextInput label="New date" type="date" value={rs.due_date} onChange={(e) => setRs({ ...rs, due_date: e.target.value })} required /><TextInput label="New time" type="time" value={rs.due_time} onChange={(e) => setRs({ ...rs, due_time: e.target.value })} /></div>
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setMode("view")}>Back</button><button className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}Reschedule</button></div>
        </form>
      )}
      {mode === "complete" && (
        <form className="mt-4 space-y-3 border-t border-surface-line pt-4 dark:border-night-line" onSubmit={(e) => { e.preventDefault(); run(() => post(`/followups/${f.id}/complete`, { outcome, next: makeNext ? { ...next, due_time: next.due_time || null } : null }), makeNext ? "Completed. Next follow-up scheduled" : "Follow-up completed"); }}>
          <TextArea label="Outcome — call or meeting result" value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="What was discussed? What was agreed?" maxLength={2000} />
          <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={makeNext} onChange={(e) => setMakeNext(e.target.checked)} />Schedule another follow-up</label>
          {makeNext && (
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput className="sm:col-span-2" label="Title" value={next.title} onChange={(e) => setNext({ ...next, title: e.target.value })} required />
              <TextInput label="Date" type="date" value={next.due_date} onChange={(e) => setNext({ ...next, due_date: e.target.value })} required />
              <TextInput label="Time" type="time" value={next.due_time} onChange={(e) => setNext({ ...next, due_time: e.target.value })} />
              <SelectInput label="Type" value={next.type} onChange={(e) => setNext({ ...next, type: e.target.value })}>{FOLLOWUP_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</SelectInput>
            </div>
          )}
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setMode("view")}>Back</button><button className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}Mark as completed</button></div>
        </form>
      )}
    </Modal>
  );
}

// ───────────── Lead / client profile section ─────────────
export function FollowupSection({ target, followups, canAdd, onChange, today = todayStr() }: { target: Target; followups: any[]; canAdd: boolean; onChange: () => void; today?: string }) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<any>(null);
  const isOpen = (f: any) => ["scheduled", "pending", "rescheduled"].includes(f.status);
  const next = [...followups.filter(isOpen)].sort((a, b) => (a.due_date + (a.due_time ?? "")).localeCompare(b.due_date + (b.due_time ?? "")))[0];
  const display = (f: any) => (isOpen(f) && (f.due_date < today) ? "overdue" : f.status);
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center justify-between">
        <div><h2 className="text-sm font-bold">Follow-up history</h2>{next ? <p className="muted text-xs">Next: {fmtDate(next.due_date)} {fmtTime(next.due_time)} — {next.title}</p> : <p className="muted text-xs">Nothing scheduled</p>}</div>
        {canAdd && <button className="btn-secondary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Schedule</button>}
      </div>
      {followups.length === 0 ? <EmptyState icon={<CalendarClock className="h-5 w-5" />} title="No follow-ups yet" hint="Schedule the next call, meeting or reminder." /> : (
        <ul className="divide-y divide-surface-line dark:divide-night-line">
          {followups.map((f) => (
            <li key={f.id}>
              <button onClick={() => setOpen({ ...f, display_status: display(f) })} className="flex w-full flex-wrap items-start justify-between gap-2 py-3 text-left hover:opacity-80">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{f.title}</p>
                  <p className="muted text-xs">{fmtDate(f.due_date)} {fmtTime(f.due_time)} · {titleCase(f.type)}{f.assigned_name ? ` · ${f.assigned_name}` : ""}</p>
                  {f.outcome && <p className="mt-1 line-clamp-2 whitespace-pre-wrap rounded-md bg-surface-alt px-2.5 py-1.5 text-xs dark:bg-night-700">{f.outcome}</p>}
                </div>
                <Badge value={display(f)} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {adding && <FollowupEditor target={target} onClose={() => setAdding(false)} onSaved={onChange} />}
      {open && <FollowupDetailModal followup={open} onClose={() => setOpen(null)} onChanged={onChange} />}
    </section>
  );
}

export function ActivityTimeline({ activities, onAddNote, noteBase }: { activities: any[]; onAddNote?: () => void; noteBase?: string }) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <section className="card p-5">
      <h2 className="mb-3 text-sm font-bold">Activity &amp; communication history</h2>
      {noteBase && (
        <form className="mb-4" onSubmit={async (e) => {
          e.preventDefault(); if (!note.trim()) return; setBusy(true);
          try { await post(`${noteBase}/notes`, { note }); setNote(""); toast.ok("Note added"); onAddNote?.(); } catch (x) { toast.err(x); } finally { setBusy(false); }
        }}>
          <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note — call summary, requirement, decision…" maxLength={5000} aria-label="New note" />
          <div className="mt-2 flex justify-end"><button className="btn-primary px-3 py-1.5" disabled={busy || !note.trim()}>{busy && <Spinner className="h-4 w-4" />}Add note</button></div>
        </form>
      )}
      {activities.length === 0 ? <p className="muted text-sm">No activity recorded yet.</p> : (
        <ol className="space-y-3.5">
          {activities.map((a) => (
            <li key={a.id} className="relative border-l-2 border-brand-200 pl-4 dark:border-brand-500/40">
              <span className="absolute -left-[5px] top-1.5 h-2 w-2 rounded-full bg-brand-500" />
              <p className="text-sm font-semibold">{a.title}</p>
              {a.description && <p className="muted mt-0.5 whitespace-pre-wrap text-sm">{a.description}</p>}
              <p className="muted mt-0.5 text-xs">{a.user_name ?? "System"} · {new Date(a.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
