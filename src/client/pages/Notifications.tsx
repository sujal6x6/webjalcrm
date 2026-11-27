import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, Settings as Cog } from "lucide-react";
import { del, post, useFetch } from "../lib/api";
import { useToast } from "../lib/app";
import { fmtDateTime, timeAgo } from "../lib/format";
import { ConfirmDialog, EmptyState, ErrorState, PageHeader, Pagination, Spinner, Tabs } from "../components/ui";

const TYPES: Record<string, string> = { followup_reminder: "Follow-up reminders", followup_today: "Today's follow-ups", followup_overdue: "Overdue follow-ups", new_lead: "New leads", client_converted: "New clients", project_assigned: "Project assignments", project_deadline: "Project deadlines", project_completed: "Completed projects", invoice_due_soon: "Invoices due soon", invoice_overdue: "Overdue invoices" };

export default function Notifications() {
  const nav = useNavigate(); const toast = useToast();
  const [tab, setTab] = useState<"all" | "unread">("all"); const [type, setType] = useState(""); const [page, setPage] = useState(1); const [clearing, setClearing] = useState(false);
  useEffect(() => setPage(1), [tab, type]);
  const p = new URLSearchParams({ page: String(page), pageSize: "25" }); if (tab === "unread") p.set("unread", "1"); if (type) p.set("type", type);
  const { data, loading, error, reload } = useFetch<any>(`/notifications/history?${p}`);
  const open = async (n: any) => { if (!n.is_read) { await post(`/notifications/${n.id}/read`).catch(() => {}); } if (n.link) nav(n.link); else reload(); };
  return (
    <>
      <PageHeader title="Notifications" subtitle="Your reminders and alerts, newest first." actions={<>
        <Link to="/settings?tab=notifications" className="btn-secondary"><Cog className="h-4 w-4" />Preferences</Link>
        <button className="btn-secondary" onClick={async () => { await post("/notifications/read-all"); toast.ok("All marked as read"); reload(); }}>Mark all as read</button>
        <button className="btn-ghost" onClick={() => setClearing(true)}>Clear read</button></>} />
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <Tabs value={tab} onChange={setTab} tabs={[{ id: "all", label: "All" }, { id: "unread", label: "Unread" }]} />
        <select className="input mb-4 w-auto" value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter by type"><option value="">All types</option>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      <div className="card overflow-hidden">
        {error ? <div className="p-6"><ErrorState message={error} onRetry={reload} /></div> : !data ? <div className="flex justify-center p-12 text-brand-600"><Spinner className="h-6 w-6" /></div> : data.notifications.length === 0 ? <EmptyState icon={<Bell className="h-5 w-5" />} title={tab === "unread" ? "You're all caught up" : "No notifications"} hint="Reminders, deadlines and alerts will appear here." /> : (
          <>
            <ul className={`divide-y divide-surface-line dark:divide-night-line ${loading ? "opacity-60" : ""}`}>{data.notifications.map((n: any) => (
              <li key={n.id}><button onClick={() => open(n)} className={`flex w-full items-start gap-3 px-5 py-3.5 text-left hover:bg-surface-alt dark:hover:bg-night-700 ${n.is_read ? "" : "bg-brand-50/60 dark:bg-brand-500/10"}`}>
                <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${n.is_read ? "bg-transparent" : "bg-brand-500"}`} aria-label={n.is_read ? "Read" : "Unread"} />
                <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{n.title}</span>{n.body && <span className="muted block text-sm">{n.body}</span>}<span className="muted block text-xs">{TYPES[n.type] ?? n.type} · {timeAgo(n.created_at)} · {fmtDateTime(n.created_at)}</span></span></button></li>))}</ul>
            <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
      {clearing && <ConfirmDialog title="Clear read notifications?" confirmLabel="Clear read" message="Notifications you have already read are permanently removed. Unread ones are kept." onClose={() => setClearing(false)} onConfirm={async () => { const r = await del("/notifications/read"); toast.ok(`${r.deleted} cleared`); setClearing(false); reload(); }} />}
    </>
  );
}
