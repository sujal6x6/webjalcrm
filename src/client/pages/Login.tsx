import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { post, useFetch } from "../lib/api";
import { useAuth } from "../lib/app";
import { PageLoader, Spinner, TextInput } from "../components/ui";

export default function Login() {
  const { refresh } = useAuth();
  const status = useFetch<{ needsSetup: boolean }>("/auth/setup-status");
  const [f, setF] = useState({ name: "", email: "", password: "", setupKey: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  if (status.loading) return <PageLoader />;
  const setup = status.data?.needsSetup ?? false;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      if (setup) await post("/auth/setup", f); else await post("/auth/login", { email: f.email, password: f.password });
      await refresh();
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };

  return (
    <main className="relative isolate flex min-h-dvh items-center justify-center overflow-hidden bg-brand-50 px-4 py-8 dark:bg-night-900">
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_left,#d9c9ff,transparent_55%),radial-gradient(ellipse_at_bottom_right,#c9dafa,transparent_55%)] dark:opacity-20" />
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(#7229e0_1px,transparent_1px)] bg-[size:24px_24px] opacity-10" />
      <div className="w-full max-w-[440px]">
        <div className="mb-7 flex items-center justify-center gap-3">
          <img src="/favicon.svg" alt="" className="size-12 rounded-xl shadow-lg shadow-brand-600/20" />
          <div>
            <p className="text-xl font-extrabold tracking-tight">Webjal Studios</p>
            <p className="muted text-xs font-bold uppercase tracking-[0.18em]">Agency CRM</p>
          </div>
        </div>
        <form onSubmit={submit} className="card space-y-5 rounded-3xl p-6 shadow-[0_18px_60px_-18px_rgba(59,32,115,0.22)] sm:p-10">
          <header>
            <h1 className="text-3xl font-extrabold tracking-tight">{setup ? "Create Super Admin" : "Welcome back"}</h1>
            <p className="muted mt-2 text-sm">{setup ? "Use your deployment setup key to create the first administrator." : "Sign in to your agency workspace."}</p>
          </header>
          {setup && <TextInput label="Your name" value={f.name} onChange={set("name")} required autoComplete="name" />}
          <div>
            <label className="label mb-2 text-sm" htmlFor="login-email">Email address</label>
            <div className="relative">
              <Mail aria-hidden="true" className="pointer-events-none absolute left-4 top-4 size-5 text-ink-mute" />
              <input id="login-email" className="input h-[52px] rounded-xl pl-12 text-base" type="email" placeholder="you@company.com"
                value={f.email} onChange={set("email")} required autoComplete="username" autoCapitalize="none" />
            </div>
          </div>
          <div>
            <label className="label mb-2 text-sm" htmlFor="login-password">Password</label>
            <div className="relative">
              <LockKeyhole aria-hidden="true" className="pointer-events-none absolute left-4 top-4 size-5 text-ink-mute" />
              <input id="login-password" className="input h-[52px] rounded-xl px-12 text-base" type={visible ? "text" : "password"}
                placeholder="Enter your password" value={f.password} onChange={set("password")} required
                autoComplete={setup ? "new-password" : "current-password"} aria-describedby={setup ? "password-hint" : undefined} />
              <button type="button" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}
                className="btn-ghost absolute right-1 top-1 size-11 p-0">
                {visible ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
              </button>
            </div>
            {setup && <p id="password-hint" className="muted mt-2 text-xs">At least 10 characters, with letters and numbers.</p>}
          </div>
          {setup && <TextInput label="Setup key" type="password" value={f.setupKey} onChange={set("setupKey")} required autoComplete="off" />}
          {err && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/15 dark:text-red-300">{err}</p>}
          <button className="btn-primary h-[52px] w-full rounded-xl text-base shadow-md shadow-brand-600/20" disabled={busy}>
            {setup ? "Create account" : "Sign in"}
            {busy ? <Spinner className="size-5" /> : <ArrowRight aria-hidden="true" className="size-5" />}
          </button>
        </form>
      </div>
    </main>
  );
}
