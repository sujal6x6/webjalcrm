import { useState, type FormEvent } from "react";
import { KeyRound, Plus, ShieldCheck, UserCog } from "lucide-react";
import { del, get, patch, post, put, useFetch } from "../lib/api";
import { useSearchParams } from "react-router-dom";
import { Check, Download, History, Minus, ShieldCheck as Shield } from "lucide-react";
import { Pagination } from "../components/ui";
import { applyTheme, useAuth, useToast, type User } from "../lib/app";
import { fmtDate, fmtDateTime, timeAgo, titleCase } from "../lib/format";
import { Badge, EmptyState, ErrorState, Modal, PageHeader, PageLoader, SelectInput, Spinner, Tabs, TextArea, TextInput } from "../components/ui";

function Profile() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ name: user!.name, phone: user!.phone ?? "", theme: user!.theme, notify_email: !!user!.notify_email });
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { const r = await patch<{ user: User }>("/auth/profile", f); setUser(r.user); applyTheme(r.user.theme); toast.ok("Profile saved"); }
    catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="card max-w-xl space-y-4 p-5">
      <h2 className="text-sm font-bold">Profile</h2>
      <TextInput label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={100} />
      <TextInput label="Email" value={user!.email} disabled hint="Ask a Super Admin if your sign-in email needs to change." />
      <TextInput label="Phone" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      <SelectInput label="Theme" value={f.theme} onChange={(e) => setF({ ...f, theme: e.target.value as User["theme"] })}>
        <option value="system">Match my device</option><option value="light">Light</option><option value="dark">Dark</option>
      </SelectInput>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={f.notify_email} onChange={(e) => setF({ ...f, notify_email: e.target.checked })} /><span><span className="font-semibold">Email me follow-up reminders</span><span className="muted block text-xs">Applies when the agency has email sending configured. In-app notifications always work.</span></span></label>
      <div className="flex justify-end"><button className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}Save profile</button></div>
    </form>
  );
}

function Password() {
  const toast = useToast();
  const [f, setF] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.newPassword !== f.confirm) { toast.err(new Error("New password and confirmation don’t match")); return; }
    setBusy(true);
    try { await post("/auth/change-password", { currentPassword: f.currentPassword, newPassword: f.newPassword }); toast.ok("Password changed. Other devices were signed out."); setF({ currentPassword: "", newPassword: "", confirm: "" }); }
    catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="card max-w-xl space-y-4 p-5">
      <h2 className="text-sm font-bold">Change password</h2>
      <TextInput label="Current password" type="password" autoComplete="current-password" value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} required />
      <TextInput label="New password" type="password" autoComplete="new-password" value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} required hint="At least 10 characters, with letters and numbers." />
      <TextInput label="Confirm new password" type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} required />
      <div className="flex justify-end"><button className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}Change password</button></div>
    </form>
  );
}

function UserModal({ target, onClose, onSaved }: { target?: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: target?.name ?? "", email: target?.email ?? "", phone: target?.phone ?? "", role: target?.role ?? "employee", password: "", is_active: target ? !!target.is_active : true });
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      if (target) await patch(`/users/${target.id}`, { name: f.name, phone: f.phone, role: f.role, is_active: f.is_active });
      else await post("/users", f);
      toast.ok(target ? "User updated" : "Employee added"); onSaved(); onClose();
    } catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <Modal title={target ? `Edit ${target.name}` : "Add user"} onClose={onClose} footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button form="user-form" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}{target ? "Save changes" : "Add user"}</button>
    </>}>
      <form id="user-form" onSubmit={submit} className="space-y-3">
        <TextInput label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={100} />
        <TextInput label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required disabled={!!target} />
        <TextInput label="Phone" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <SelectInput label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          <option value="employee">Employee — assigned leads, projects and follow-ups</option><option value="super_admin">Super Admin — full access</option>
        </SelectInput>
        {!target && <TextInput label="Temporary password" type="text" autoComplete="off" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required hint="At least 10 characters, with letters and numbers. Share it securely; they can change it after signing in." />}
        {target && <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Account is active (inactive users are signed out and can’t sign in)</label>}
      </form>
    </Modal>
  );
}

function ResetModal({ target, onClose }: { target: any; onClose: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Reset password for ${target.name}`} onClose={onClose} footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={busy || !pw} onClick={async () => { setBusy(true); try { await post(`/users/${target.id}/reset-password`, { password: pw }); toast.ok("Password reset. The user was signed out everywhere."); onClose(); } catch (x) { toast.err(x); } finally { setBusy(false); } }}>
        {busy && <Spinner className="h-4 w-4" />}Reset password</button>
    </>}>
      <TextInput label="New temporary password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} hint="At least 10 characters, with letters and numbers." />
    </Modal>
  );
}

const ZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York", "America/Los_Angeles", "Australia/Sydney", "UTC"];
function FollowupSettings() {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch<any>("/settings/followups");
  const [f, setF] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Couldn’t load settings"} onRetry={reload} />;
  const v = f ?? data;
  const set = (k: string, val: any) => setF({ ...v, [k]: val });
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await put("/settings/followups", { timezone: v.timezone, default_reminder_minutes: Number(v.default_reminder_minutes), default_followup_duration: Number(v.default_followup_duration), default_reminder_time: v.default_reminder_time, email_reminders: v.email_reminders, overdue_alerts: v.overdue_alerts }); toast.ok("Follow-up settings saved"); setF(null); reload(); }
    catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="card max-w-xl space-y-4 p-5">
      <h2 className="text-sm font-bold">Follow-ups & reminders</h2>
      <div><TextInput label="Business timezone" list="zones" value={v.timezone} onChange={(e) => set("timezone", e.target.value)} required hint="Dates, “today” and reminder times follow this timezone." /><datalist id="zones">{ZONES.map((z) => <option key={z} value={z} />)}</datalist></div>
      <SelectInput label="Default reminder" value={v.default_reminder_minutes} onChange={(e) => set("default_reminder_minutes", e.target.value)}><option value={15}>15 minutes before</option><option value={30}>30 minutes before</option><option value={60}>1 hour before</option><option value={1440}>1 day before</option></SelectInput>
      <TextInput label="Default follow-up duration (minutes)" type="number" min={5} max={480} value={v.default_followup_duration} onChange={(e) => set("default_followup_duration", e.target.value)} required />
      <TextInput label="Reminder time for follow-ups with no time set" type="time" value={v.default_reminder_time} onChange={(e) => set("default_reminder_time", e.target.value)} required hint="A date-only follow-up is treated as due at this time when scheduling reminders." />
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={v.overdue_alerts} onChange={(e) => set("overdue_alerts", e.target.checked)} />Send an overdue alert when a follow-up is missed</label>
      <div><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={v.email_reminders} onChange={(e) => set("email_reminders", e.target.checked)} disabled={!data.email_configured} />Also send reminders by email</label>
        <p className="muted mt-1 text-xs">{data.email_configured ? "Email sending is configured." : "Email sending isn’t configured yet. Add the RESEND_API_KEY secret and EMAIL_FROM variable (see README), then this option takes effect."}</p></div>
      <div className="flex justify-end"><button className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}Save settings</button></div>
    </form>
  );
}

function BusinessSettings() {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch<any>("/business");
  const [f, setF] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoV, setLogoV] = useState(0);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Couldn’t load settings"} onRetry={reload} />;
  const v = f ?? data;
  const set = (k: string, val: any) => setF({ ...v, [k]: val });
  const text = (k: string, label: string, props: any = {}) => <TextInput label={label} value={v[k] ?? ""} onChange={(e) => set(k, e.target.value)} {...props} />;
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const { states, has_logo, documents_issued, proformas_created, ready_for_tax_invoices, business_state_code, ...body } = v;
      await put("/business", { ...body, proforma_validity_days: Number(body.proforma_validity_days) });
      toast.ok("Business settings saved"); setF(null); reload();
    } catch (x) { toast.err(x); } finally { setBusy(false); }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return; setLogoBusy(true);
    const form = new FormData(); form.set("file", file);
    try { const r = await fetch("/api/business/logo", { method: "POST", body: form, credentials: "same-origin" }); const d: any = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error ?? "Upload failed"); toast.ok("Logo updated"); setLogoV((n) => n + 1); reload(); }
    catch (x) { toast.err(x); } finally { setLogoBusy(false); }
  };
  return (
    <form onSubmit={submit} className="max-w-3xl space-y-5">
      {!data.ready_for_tax_invoices && <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">Add your GSTIN, state and address to start issuing GST tax invoices. Until then you can create drafts and proforma invoices.</div>}
      <section className="card space-y-4 p-5">
        <h2 className="text-sm font-bold">Business profile</h2>
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-28 items-center justify-center overflow-hidden rounded-lg border border-dashed border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700">{data.has_logo ? <img key={logoV} src={`/api/business/logo?v=${logoV}`} alt="Business logo" className="max-h-full max-w-full object-contain" /> : <span className="muted text-xs">No logo</span>}</div>
          <div><label className="btn-secondary cursor-pointer">{logoBusy ? <Spinner className="h-4 w-4" /> : null}Upload logo<input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} /></label>
            {data.has_logo && <button type="button" className="btn-ghost ml-2 text-red-600 dark:text-red-400" onClick={async () => { await del("/business/logo"); reload(); setLogoV((n) => n + 1); }}>Remove</button>}
            <p className="muted mt-1 text-xs">PNG or JPG, under 1 MB. Printed on invoices.</p></div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {text("agency_name", "Agency name *", { required: true, maxLength: 120 })}{text("business_phone", "Phone", { type: "tel" })}
          {text("business_email", "Email", { type: "email" })}{text("business_website", "Website")}
          <div className="sm:col-span-2"><TextArea label="Business address *" value={v.business_address ?? ""} onChange={(e) => set("business_address", e.target.value)} maxLength={500} /></div>
          {text("business_gstin", "GSTIN", { maxLength: 15, placeholder: "15 characters", onChange: (e: any) => set("business_gstin", e.target.value.toUpperCase()), hint: "Required to issue tax invoices." })}
          <SelectInput label="State *" value={v.business_state ?? ""} onChange={(e) => set("business_state", e.target.value)}>
            <option value="">{v.business_state_code ? `Select state (current code ${v.business_state_code})` : "Select state"}</option>{data.states.filter((s: any) => !["96", "97"].includes(s.code)).map((s: any) => <option key={s.code} value={s.name}>{s.name} ({s.code})</option>)}</SelectInput>
        </div>
      </section>
      <section className="card space-y-3 p-5"><h2 className="text-sm font-bold">Bank & payment details</h2><p className="muted -mt-2 text-xs">Printed on invoices so clients know where to pay.</p>
        <div className="grid gap-3 sm:grid-cols-2">{text("bank_name", "Bank name")}{text("bank_account_name", "Account holder")}{text("bank_account_number", "Account number")}{text("bank_ifsc", "IFSC", { onChange: (e: any) => set("bank_ifsc", e.target.value.toUpperCase()) })}{text("bank_branch", "Branch")}{text("upi_id", "UPI ID")}</div></section>
      <section className="card space-y-3 p-5"><h2 className="text-sm font-bold">Invoice settings</h2>
        <div className="grid gap-3 sm:grid-cols-4">{text("proforma_prefix", "Proforma prefix", { maxLength: 5 })}{text("tax_invoice_prefix", "Tax invoice prefix", { maxLength: 5 })}{text("credit_note_prefix", "Credit note prefix", { maxLength: 5 })}{text("debit_note_prefix", "Debit note prefix", { maxLength: 5 })}</div>
        <p className="muted text-xs">Numbers look like <span className="font-mono">{(v.tax_invoice_prefix || "INV")}/26-27/0001</span>: sequential, restarting each financial year (April–March), at most 16 characters as GST requires. Proforma and tax invoice series are separate.{data.documents_issued > 0 ? " Changing a prefix only affects future documents." : ""}</p>
        <div className="grid gap-3 sm:grid-cols-2"><TextInput label="Proforma validity (days)" type="number" min={1} max={365} value={v.proforma_validity_days} onChange={(e) => set("proforma_validity_days", e.target.value)} />
          <label className="flex items-center gap-2 self-end pb-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={v.round_off_invoice} onChange={(e) => set("round_off_invoice", e.target.checked)} />Round invoice totals to the nearest rupee</label></div>
        <TextArea label="Default payment terms" value={v.default_payment_terms ?? ""} onChange={(e) => set("default_payment_terms", e.target.value)} maxLength={1000} />
        <TextArea label="Default terms & conditions" rows={4} value={v.default_invoice_terms ?? ""} onChange={(e) => set("default_invoice_terms", e.target.value)} maxLength={3000} />
        <p className="muted text-xs">GST rates are set per service and per invoice line; nothing is assumed. Confirm SAC codes and rates with your CA.</p></section>
      <div className="flex justify-end"><button className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}Save business settings</button></div>
    </form>
  );
}

function Sessions() {
  const toast = useToast();
  const { data, loading, reload } = useFetch<any>("/auth/sessions");
  const device = (ua: string | null) => {
    if (!ua) return "Unknown device";
    const kind = /iPhone|Android|Mobile/i.test(ua) ? "Phone" : "Computer";
    const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
    return `${kind} · ${browser}`;
  };
  return (
    <section className="card max-w-xl p-5">
      <div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-bold">Where you’re signed in</h2><p className="muted text-xs">Sessions last 7 days. Sign out any you don’t recognise.</p></div>
        {data && data.sessions.length > 1 && <button className="btn-secondary px-3 py-1.5 text-xs" onClick={async () => { const r = await post("/auth/sessions/revoke-others"); toast.ok(`Signed out ${r.revoked} other device${r.revoked === 1 ? "" : "s"}`); reload(); }}>Sign out other devices</button>}</div>
      {loading && !data ? <Spinner className="h-5 w-5 text-brand-600" /> : <ul className="divide-y divide-surface-line dark:divide-night-line">{data?.sessions.map((x: any) => (
        <li key={x.id} className="flex items-center justify-between gap-3 py-2.5"><div><p className="text-sm font-semibold">{device(x.user_agent)}{x.current && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">This device</span>}</p><p className="muted text-xs">IP {x.ip ?? "unknown"} · signed in {timeAgo(x.created_at)}</p></div></li>))}</ul>}
    </section>
  );
}

function NotificationPrefs() {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch<any>("/notifications/preferences");
  const [rows, setRows] = useState<any[] | null>(null); const [busy, setBusy] = useState(false);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Couldn’t load preferences"} onRetry={reload} />;
  const v: any[] = rows ?? data.preferences;
  const set = (type: string, k: "in_app" | "email", val: boolean) => setRows(v.map((r) => (r.type === type ? { ...r, [k]: val } : r)));
  return (
    <div className="max-w-3xl space-y-4">
      <section className="card overflow-hidden">
        <div className="border-b border-surface-line px-5 py-3 dark:border-night-line"><h2 className="text-sm font-bold">What should we tell you about?</h2><p className="muted text-xs">In-app alerts appear in the bell and on the Notifications page. Email only works when the agency has email sending configured{data.master_email ? "" : ", and you’ve turned email off in your profile"}.</p></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[520px]"><thead className="border-b border-surface-line dark:border-night-line"><tr><th className="th">Notification</th><th className="th text-center">In-app</th><th className="th text-center">Email</th></tr></thead>
          <tbody className="divide-y divide-surface-line dark:divide-night-line">{v.map((r) => (
            <tr key={r.type}><td className="td"><p className="font-semibold">{r.label}</p><p className="muted text-xs">{r.description}</p></td>
              <td className="td text-center"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={r.in_app} onChange={(e) => set(r.type, "in_app", e.target.checked)} aria-label={`${r.label}: in-app`} /></td>
              <td className="td text-center">{r.emailable ? <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={r.email} disabled={!data.master_email} onChange={(e) => set(r.type, "email", e.target.checked)} aria-label={`${r.label}: email`} /> : <Minus className="mx-auto h-4 w-4 text-ink-mute" aria-label="Not available by email" />}</td></tr>))}</tbody></table></div>
      </section>
      <div className="flex justify-end"><button className="btn-primary" disabled={busy || !rows} onClick={async () => { setBusy(true); try { await put("/notifications/preferences", { preferences: v.map(({ type, in_app, email }) => ({ type, in_app, email })) }); toast.ok("Preferences saved"); setRows(null); reload(); } catch (x) { toast.err(x); } finally { setBusy(false); } }}>{busy && <Spinner className="h-4 w-4" />}Save preferences</button></div>
    </div>
  );
}

const PERMS: [string, string, string][] = [
  ["Dashboard", "Full, including finance", "Own leads, follow-ups and projects only"], ["Leads", "All leads; convert, delete, reassign", "Only leads assigned to them; can edit, add notes and follow-ups"],
  ["Clients", "Full: create, edit, archive, pricing, documents", "Read-only view of clients linked to their leads or projects (no GSTIN or billing address)"], ["Projects & tasks", "Full", "Assigned projects: update status, notes and tasks; no values or billing"],
  ["Follow-ups & calendar", "Everyone's", "Their own"], ["Services & pricing", "Manage", "Not visible"], ["Proforma & tax invoices, credit/debit notes", "Create, issue, cancel", "No access"], ["Payments & outstanding", "Record, void", "No access"],
  ["Expenses & profit", "Full", "No access"], ["Reports & exports", "All reports, CSV/PDF", "No access"], ["Employees & roles", "Manage, reset passwords", "No access"], ["Business settings, audit log, backups", "Full", "No access"],
  ["Notifications", "All types", "Follow-ups, assignments and deadlines"],
];
function Roles() {
  return (
    <div className="max-w-4xl space-y-3">
      <p className="muted text-sm">Two roles are built in. Permissions are enforced on the server for every request. Hiding a button is never the only protection.</p>
      <div className="card overflow-x-auto"><table className="w-full min-w-[640px]"><thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th">Area</th><th className="th">Super Admin</th><th className="th">Employee</th></tr></thead>
        <tbody className="divide-y divide-surface-line dark:divide-night-line">{PERMS.map(([a, s, e]) => <tr key={a}><td className="td font-semibold">{a}</td><td className="td"><span className="flex gap-1.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />{s}</span></td>
          <td className="td">{e === "No access" || e === "Not visible" ? <span className="muted flex gap-1.5"><Minus className="mt-0.5 h-4 w-4 shrink-0" />{e}</span> : <span className="flex gap-1.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />{e}</span>}</td></tr>)}</tbody></table></div>
    </div>
  );
}

function AuditLog() {
  const [area, setArea] = useState(""); const [q, setQ] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [page, setPage] = useState(1);
  const p = new URLSearchParams({ page: String(page), pageSize: "30" }); if (area) p.set("action", `${area}.`); else if (q.trim()) p.set("action", q.trim()); if (from) p.set("from", from); if (to) p.set("to", to);
  const { data, loading, error, reload } = useFetch<any>(`/admin/audit?${p}`);
  return (
    <div className="space-y-3">
      <p className="muted text-sm">Every sign-in, financial action, setting change and export is recorded here and can't be edited.</p>
      <div className="card grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <select className="input" value={area} onChange={(e) => { setArea(e.target.value); setPage(1); }} aria-label="Area"><option value="">All areas</option>{data?.areas.map((a: string) => <option key={a} value={a}>{titleCase(a)}</option>)}</select>
        <input className="input" placeholder="Action contains…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} disabled={!!area} aria-label="Action text" />
        <input className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} aria-label="From date" /><input className="input" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} aria-label="To date" />
      </div>
      <div className="card overflow-hidden">{error ? <div className="p-6"><ErrorState message={error} onRetry={reload} /></div> : !data ? <div className="flex justify-center p-10 text-brand-600"><Spinner className="h-6 w-6" /></div> : data.entries.length === 0 ? <EmptyState icon={<History className="h-5 w-5" />} title="No matching entries" /> : (
        <><div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}><table className="w-full min-w-[760px]"><thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th">When</th><th className="th">Who</th><th className="th">Action</th><th className="th">Record</th><th className="th">Details</th><th className="th">IP</th></tr></thead>
          <tbody className="divide-y divide-surface-line dark:divide-night-line">{data.entries.map((e: any) => (
            <tr key={e.id}><td className="td whitespace-nowrap text-xs">{fmtDateTime(e.created_at)}</td><td className="td">{e.user_name ?? "System"}</td><td className="td font-mono text-xs">{e.action}</td><td className="td text-xs">{e.entity_type ? `${e.entity_type}${e.entity_id ? ` #${e.entity_id}` : ""}` : "—"}</td>
              <td className="td max-w-xs truncate font-mono text-xs text-ink-soft dark:text-slate-400" title={e.details ?? ""}>{e.details ?? ""}</td><td className="td text-xs">{e.ip ?? "—"}</td></tr>))}</tbody></table></div>
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} /></>)}</div>
    </div>
  );
}

function Backups() {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch<any>("/admin/backups");
  const [busy, setBusy] = useState(false); const [checks, setChecks] = useState(false);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Couldn’t load backups"} onRetry={reload} />;
  const size = (n: number) => (n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
  return (
    <div className="max-w-3xl space-y-4">
      <section className="card p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div className="max-w-md"><h2 className="text-sm font-bold">Database backups</h2>
        <p className="muted mt-1 text-sm">A full copy of your records is saved automatically every night (about 2 AM IST) and the last 30 are kept in private storage. You can also take one now, for example before a big clean-up.</p></div>
        <button className="btn-primary" disabled={busy} onClick={async () => { setBusy(true); try { await post("/admin/backups"); toast.ok("Backup created"); reload(); } catch (x) { toast.err(x); } finally { setBusy(false); } }}>{busy && <Spinner className="h-4 w-4" />}Back up now</button></div>
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">Backup files contain business records and password hashes. Download them only when needed and store them somewhere private. D1 Time Travel (point-in-time restore for 7 days on Free and 30 days on Paid) is a second safety net, see the README for restore steps.</p></section>
      <section className="card overflow-hidden">{data.backups.length === 0 ? <EmptyState icon={<Shield className="h-5 w-5" />} title="No backups yet" hint="The first automatic backup runs tonight, or take one now." /> : (
        <table className="w-full"><thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th">Created</th><th className="th">Type</th><th className="th text-right">Size</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-surface-line dark:divide-night-line">{data.backups.map((b: any) => <tr key={b.key}><td className="td">{fmtDateTime(b.created)}</td><td className="td">{b.trigger === "scheduled" ? "Automatic" : "Manual"}</td><td className="td text-right">{size(b.size)}</td>
            <td className="td text-right"><a className="btn-secondary px-2.5 py-1 text-xs" href={`/api/admin/backups/${b.name}`}><Download className="h-3.5 w-3.5" />Download</a></td></tr>)}</tbody></table>)}</section>
      <section className="card flex flex-wrap items-center justify-between gap-3 p-5"><div className="max-w-md"><h2 className="text-sm font-bold">Run reminder and alert checks now</h2><p className="muted text-sm">These normally run every minute in the background. Use this to test reminders, deadline alerts and overdue-invoice alerts straight away.</p></div>
        <button className="btn-secondary" disabled={checks} onClick={async () => { setChecks(true); try { const r = await post("/admin/run-checks"); toast.ok(`Done. ${r.reminders + r.overdue + r.digests + r.deadlines + r.invoices} new notification(s)`); } catch (x) { toast.err(x); } finally { setChecks(false); } }}>{checks && <Spinner className="h-4 w-4" />}Run checks</button></section>
    </div>
  );
}

function Employees() {
  const { user } = useAuth();
  const { data, loading, error, reload } = useFetch<{ users: any[] }>("/users");
  const [modal, setModal] = useState<{ kind: "add" } | { kind: "edit" | "reset"; u: any } | null>(null);
  if (loading && !data) return <PageLoader />;
  if (error || !data) return <ErrorState message={error ?? "Couldn’t load users"} onRetry={reload} />;
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <p className="muted text-sm">Super Admins can see everything. Employees only see leads and projects assigned to them, plus limited client details.</p>
        <button className="btn-primary shrink-0" onClick={() => setModal({ kind: "add" })}><Plus className="h-4 w-4" />Add user</button>
      </div>
      <div className="card overflow-hidden">
        {data.users.length === 0 ? <EmptyState title="No users" /> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[640px]">
            <thead className="border-b border-surface-line bg-surface-alt dark:border-night-line dark:bg-night-700/50"><tr><th className="th">Name</th><th className="th">Role</th><th className="th">Status</th><th className="th">Last sign-in</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-surface-line dark:divide-night-line">
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td className="td"><p className="font-semibold">{u.name}{u.id === user?.id && <span className="muted font-normal"> (you)</span>}</p><p className="muted text-xs">{u.email}</p></td>
                  <td className="td"><Badge value={u.role} label={u.role === "super_admin" ? "Super Admin" : "Employee"} /></td>
                  <td className="td"><Badge value={u.is_active ? "active" : "inactive"} /></td>
                  <td className="td">{u.last_login_at ? timeAgo(u.last_login_at) : "Never"}<p className="muted text-xs">Added {fmtDate(u.created_at)}</p></td>
                  <td className="td"><div className="flex justify-end gap-1.5">
                    <button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setModal({ kind: "edit", u })}><UserCog className="h-3.5 w-3.5" />Edit</button>
                    <button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setModal({ kind: "reset", u })}><KeyRound className="h-3.5 w-3.5" />Reset password</button>
                  </div></td>
                </tr>
              ))}
            </tbody></table></div>
        )}
      </div>
      {modal?.kind === "add" && <UserModal onClose={() => setModal(null)} onSaved={reload} />}
      {modal?.kind === "edit" && <UserModal target={modal.u} onClose={() => setModal(null)} onSaved={reload} />}
      {modal?.kind === "reset" && <ResetModal target={modal.u} onClose={() => setModal(null)} />}
    </>
  );
}

export default function Settings() {
  const { isAdmin } = useAuth();
  const [qs] = useSearchParams();
  const [tab, setTab] = useState<"profile" | "password" | "notifications" | "business" | "followups" | "team" | "roles" | "audit" | "backups">((qs.get("tab") as any) || "profile");
  return (
    <>
      <PageHeader title="Settings" subtitle="Your account and, for Super Admins, your team." />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "profile", label: "Profile" }, { id: "password", label: "Password" }, { id: "notifications", label: "Notifications" }, ...(isAdmin ? [{ id: "business" as const, label: "Business & invoicing" }, { id: "followups" as const, label: "Follow-ups" }, { id: "team" as const, label: "Employees" }, { id: "roles" as const, label: "Roles & permissions" }, { id: "audit" as const, label: "Audit log" }, { id: "backups" as const, label: "Backups" }] : [])]} />
      {tab === "profile" && <div className="space-y-5"><Profile /><Sessions /></div>}
      {tab === "password" && <Password />}
      {tab === "notifications" && <NotificationPrefs />}
      {tab === "roles" && isAdmin && <Roles />}
      {tab === "audit" && isAdmin && <AuditLog />}
      {tab === "backups" && isAdmin && <Backups />}
      {tab === "business" && isAdmin && <BusinessSettings />}
      {tab === "followups" && isAdmin && <FollowupSettings />}
      {tab === "team" && isAdmin && <Employees />}
      {tab === "profile" && !isAdmin && <p className="muted mt-4 flex items-center gap-1.5 text-xs"><ShieldCheck className="h-3.5 w-3.5" />Your role is Employee. Business and invoice settings are managed by Super Admins.</p>}
    </>
  );
}
