import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { ApiError, get, patch, post } from "./api";

export interface User { id: number; name: string; email: string; phone: string | null; theme: "light" | "dark" | "system"; notify_email: number; role: "super_admin" | "employee" }

// ───────── Auth ─────────
interface AuthCtx { user: User | null; loading: boolean; isAdmin: boolean; refresh: () => Promise<void>; logout: () => Promise<void>; setUser: (u: User) => void }
const AuthContext = createContext<AuthCtx>(null!);
export const useAuth = () => useContext(AuthContext);

export function applyTheme(t: "light" | "dark" | "system") {
  const dark = t === "dark" || (t === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  try { localStorage.setItem("wj-theme", t === "system" ? "" : t); } catch { /* storage unavailable */ }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try { const r = await get<{ user: User }>("/auth/me"); setUser(r.user); applyTheme(r.user.theme); }
    catch { setUser(null); } finally { setLoading(false); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { const h = () => setUser(null); window.addEventListener("wj-unauthorized", h); return () => window.removeEventListener("wj-unauthorized", h); }, []);
  const logout = async () => { try { await post("/auth/logout"); } finally { setUser(null); } };
  return <AuthContext.Provider value={{ user, loading, isAdmin: user?.role === "super_admin", refresh, logout, setUser }}>{children}</AuthContext.Provider>;
}

export async function saveTheme(user: User, theme: User["theme"], setUser: (u: User) => void) {
  applyTheme(theme);
  try { const r = await patch<{ user: User }>("/auth/profile", { name: user.name, phone: user.phone, theme, notify_email: !!user.notify_email }); setUser(r.user); } catch { /* theme still applied locally */ }
}

// ───────── Toasts ─────────
type Toast = { id: number; kind: "ok" | "err"; text: string };
const ToastContext = createContext<{ ok: (t: string) => void; err: (e: unknown) => void }>(null!);
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = (kind: Toast["kind"], text: string) => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s, { id, kind, text }]);
    setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), kind === "err" ? 6000 : 3500);
  };
  const value = { ok: (t: string) => push("ok", t), err: (e: unknown) => push("err", e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong") };
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className="pointer-events-auto card flex items-start gap-2.5 p-3 text-sm shadow-lg">
            {t.kind === "ok" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
