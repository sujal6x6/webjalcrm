import { useState, type FormEvent } from "react";
import { post, useFetch } from "../lib/api";
import { useAuth } from "../lib/app";
import { PageLoader, Spinner, TextInput } from "../components/ui";

export default function Login() {
  const { refresh } = useAuth();
  const status = useFetch<{ needsSetup: boolean }>("/auth/setup-status");
  const [f, setF] = useState({ name: "", email: "", password: "", setupKey: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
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
    <div className="flex min-h-screen items-center justify-center bg-surface-alt px-4 py-10 dark:bg-night-900">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-600">
            <svg viewBox="0 0 32 32" className="h-6 w-6"><path d="M7 10l4 12 5-9 5 9 4-12" fill="none" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
          <div><p className="text-lg font-extrabold leading-tight">Webjal Studios</p><p className="muted text-sm">Agency CRM</p></div>
        </div>
        <form onSubmit={submit} className="card space-y-4 p-6 shadow-sm">
          <div>
            <h1 className="text-lg font-bold">{setup ? "Create the Super Admin account" : "Sign in"}</h1>
            <p className="muted mt-0.5 text-sm">{setup ? "This runs once. Use the SETUP_KEY secret you configured for this deployment." : "Use the account your administrator created for you."}</p>
          </div>
          {setup && <TextInput label="Your name" value={f.name} onChange={set("name")} required autoComplete="name" />}
          <TextInput label="Email" type="email" value={f.email} onChange={set("email")} required autoComplete="username" />
          <TextInput label="Password" type="password" value={f.password} onChange={set("password")} required autoComplete={setup ? "new-password" : "current-password"}
            hint={setup ? "At least 10 characters, with letters and numbers." : undefined} />
          {setup && <TextInput label="Setup key" type="password" value={f.setupKey} onChange={set("setupKey")} required autoComplete="off" />}
          {err && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/15 dark:text-red-300">{err}</p>}
          <button className="btn-primary w-full" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}{setup ? "Create account" : "Sign in"}</button>
        </form>
      </div>
    </div>
  );
}
