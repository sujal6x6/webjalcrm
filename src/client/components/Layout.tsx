import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { BarChart3, Bell, Briefcase, Receipt, TrendingDown, Wallet, Building2, CalendarDays, ChevronsLeft, ChevronsRight, FolderKanban, KeyRound, LayoutDashboard, LogOut, Menu, Moon, Search, Settings, Sun, UserRound, X } from "lucide-react";
import { saveTheme, useAuth } from "../lib/app";
import { get, post } from "../lib/api";
import { timeAgo } from "../lib/format";
import { Spinner, useDebounced } from "./ui";

const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/leads", label: "Leads", icon: UserRound },
  { to: "/clients", label: "Clients", icon: Building2 },
  { to: "/projects", label: "Projects", icon: FolderKanban },
  { to: "/followups", label: "Follow-ups", icon: CalendarDays },
  { to: "/invoices", label: "Invoices", icon: Receipt, admin: true },
  { to: "/payments", label: "Payments", icon: Wallet, admin: true },
  { to: "/expenses", label: "Expenses", icon: TrendingDown, admin: true },
  { to: "/reports", label: "Reports", icon: BarChart3, admin: true },
  { to: "/services", label: "Services", icon: Briefcase, admin: true },
  { to: "/settings", label: "Settings", icon: Settings },
];

function NotificationBell() {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ notifications: any[]; unread: number }>({ notifications: [], unread: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const load = () => get("/notifications").then(setData).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, []);
  useEffect(() => { const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); }; document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h); }, []);
  const click = async (n: any) => { setOpen(false); if (!n.is_read) { await post(`/notifications/${n.id}/read`).catch(() => {}); load(); } if (n.link) nav(n.link); };
  return (
    <div ref={ref} className="relative">
      <button className="btn-ghost relative p-2" aria-label={`Notifications${data.unread ? `, ${data.unread} unread` : ""}`} aria-expanded={open} onClick={() => { setOpen((o) => !o); if (!open) load(); }}>
        <Bell className="h-[18px] w-[18px]" />{data.unread > 0 && <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{data.unread > 9 ? "9+" : data.unread}</span>}
      </button>
      {open && (
        <div className="card fixed inset-x-3 top-14 z-40 max-h-[70vh] overflow-y-auto shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96">
          <div className="sticky top-0 flex items-center justify-between border-b border-surface-line bg-white px-4 py-2.5 dark:border-night-line dark:bg-night-800">
            <p className="text-sm font-bold">Notifications</p>
            {data.unread > 0 && <button className="text-xs font-semibold text-brand-600 hover:underline" onClick={async () => { await post("/notifications/read-all"); load(); }}>Mark all as read</button>}
          </div>
          {data.notifications.length === 0 ? <p className="muted p-6 text-center text-sm">You’re all caught up. Reminders and alerts will appear here.</p> : (
            <ul className="divide-y divide-surface-line dark:divide-night-line">{data.notifications.slice(0, 8).map((n) => (
              <li key={n.id}><button onClick={() => click(n)} className={`flex w-full gap-2.5 px-4 py-3 text-left hover:bg-surface-alt dark:hover:bg-night-700 ${n.is_read ? "" : "bg-brand-50/60 dark:bg-brand-500/10"}`}>
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.is_read ? "bg-transparent" : "bg-brand-500"}`} />
                <span className="min-w-0"><span className="block text-sm font-semibold">{n.title}</span>{n.body && <span className="muted block truncate text-xs">{n.body}</span>}<span className="muted block text-xs">{timeAgo(n.created_at)}</span></span></button></li>))}</ul>
          )}
          <button className="sticky bottom-0 w-full border-t border-surface-line bg-white px-4 py-2.5 text-center text-sm font-bold text-brand-600 hover:bg-surface-alt dark:border-night-line dark:bg-night-800 dark:hover:bg-night-700" onClick={() => { setOpen(false); nav("/notifications"); }}>View all notifications</button>
        </div>
      )}
    </div>
  );
}

function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5 px-1" aria-label="Webjal Studios CRM home">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-600">
        <svg viewBox="0 0 32 32" className="h-5 w-5"><path d="M7 10l4 12 5-9 5 9 4-12" fill="none" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
      {!compact && <span className="leading-tight"><span className="block text-sm font-extrabold">Webjal Studios</span><span className="muted block text-xs">Agency CRM</span></span>}
    </Link>
  );
}

function GlobalSearch() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<{ leads: any[]; clients: any[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const dq = useDebounced(q.trim(), 250);
  const nav = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (dq.length < 2) { setRes(null); return; }
    let live = true; setBusy(true);
    get(`/search?q=${encodeURIComponent(dq)}`).then((r) => live && setRes(r)).catch(() => live && setRes(null)).finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [dq]);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h);
  }, []);
  const go = (to: string) => { setOpen(false); setQ(""); nav(to); };
  const empty = res && !res.leads.length && !res.clients.length;
  return (
    <div ref={box} className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
      <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} placeholder="Search leads and clients…"
        className="input pl-9" aria-label="Search leads and clients" />
      {open && dq.length >= 2 && (
        <div className="card absolute left-0 right-0 top-full z-40 mt-1.5 max-h-96 overflow-y-auto p-1.5 shadow-xl">
          {busy && !res && <div className="flex justify-center p-4 text-brand-600"><Spinner /></div>}
          {empty && <p className="muted p-3 text-sm">No leads or clients match “{dq}”.</p>}
          {res?.leads.length ? <p className="muted px-2.5 pb-1 pt-2 text-xs font-semibold">Leads</p> : null}
          {res?.leads.map((l) => (
            <button key={`l${l.id}`} onClick={() => go(`/leads/${l.id}`)} className="flex w-full flex-col rounded-lg px-2.5 py-2 text-left hover:bg-surface-alt dark:hover:bg-night-700">
              <span className="text-sm font-semibold">{l.name}</span><span className="muted text-xs">{l.business_name ?? "No business name"}</span>
            </button>
          ))}
          {res?.clients.length ? <p className="muted px-2.5 pb-1 pt-2 text-xs font-semibold">Clients</p> : null}
          {res?.clients.map((l) => (
            <button key={`c${l.id}`} onClick={() => go(`/clients/${l.id}`)} className="flex w-full flex-col rounded-lg px-2.5 py-2 text-left hover:bg-surface-alt dark:hover:bg-night-700">
              <span className="text-sm font-semibold">{l.name}</span><span className="muted text-xs">{l.business_name ?? "No business name"}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ProfileMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h);
  }, []);
  if (!user) return null;
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-100 text-sm font-bold text-brand-800 dark:bg-brand-500/25 dark:text-brand-200" aria-label="Account menu" aria-expanded={open}>{initials}</button>
      {open && (
        <div className="card absolute right-0 top-full z-40 mt-2 w-60 p-1.5 shadow-xl">
          <div className="border-b border-surface-line px-3 py-2.5 dark:border-night-line">
            <p className="truncate text-sm font-bold">{user.name}</p>
            <p className="muted truncate text-xs">{user.email}</p>
            <p className="mt-1 text-xs font-semibold text-brand-600">{user.role === "super_admin" ? "Super Admin" : "Employee"}</p>
          </div>
          <button onClick={() => { setOpen(false); nav("/settings"); }} className="btn-ghost w-full justify-start"><KeyRound className="h-4 w-4" />Account &amp; password</button>
          <button onClick={logout} className="btn-ghost w-full justify-start text-red-600 dark:text-red-400"><LogOut className="h-4 w-4" />Sign out</button>
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { user, setUser } = useAuth();
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem("wj-collapsed") === "1"; } catch { return false; } });
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  useEffect(() => setDrawer(false), [loc.pathname]);
  useEffect(() => { try { localStorage.setItem("wj-collapsed", collapsed ? "1" : "0"); } catch { /* ignore */ } }, [collapsed]);
  const dark = document.documentElement.classList.contains("dark");
  const [, force] = useState(0);

  const nav = (compact: boolean) => (
    <nav className="mt-6 flex flex-col gap-1" aria-label="Main">
      {NAV.filter((n) => !n.admin || user?.role === "super_admin").map((n) => (
        <NavLink key={n.to} to={n.to} end={n.end} title={compact ? n.label : undefined}
          className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors ${compact ? "justify-center" : ""} ${isActive ? "bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-200" : "muted hover:bg-surface-alt dark:hover:bg-night-700"}`}>
          <n.icon className="h-[18px] w-[18px] shrink-0" />{!compact && n.label}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <aside className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-surface-line bg-white p-3 transition-[width] duration-200 dark:border-night-line dark:bg-night-800 lg:flex ${collapsed ? "w-[68px]" : "w-60"}`}>
        <div className={`flex items-center ${collapsed ? "justify-center" : "justify-between"}`}>
          <Logo compact={collapsed} />
        </div>
        {nav(collapsed)}
        <button onClick={() => setCollapsed((c) => !c)} className="btn-ghost mt-auto justify-center" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" />Collapse</>}
        </button>
      </aside>

      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDrawer(false)} />
          <aside className="relative flex h-full w-64 flex-col bg-white p-3 dark:bg-night-800">
            <div className="flex items-center justify-between"><Logo /><button className="btn-ghost p-1.5" onClick={() => setDrawer(false)} aria-label="Close menu"><X className="h-4 w-4" /></button></div>
            {nav(false)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-surface-line bg-white/90 px-4 py-2.5 backdrop-blur dark:border-night-line dark:bg-night-800/90 sm:px-6">
          <button className="btn-ghost p-2 lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-1.5">
            <NotificationBell />
            <button className="btn-ghost p-2" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              onClick={() => { if (user) saveTheme(user, dark ? "light" : "dark", setUser); force((n) => n + 1); }}>
              {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>
            <ProfileMenu />
          </div>
        </header>
        <main className="crm-sections mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6"><Outlet /></main>
      </div>
    </div>
  );
}
