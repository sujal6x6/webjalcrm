import { useEffect, useId, useRef, useState, type ReactNode, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import { TONE, titleCase } from "../lib/format";

export const Spinner = ({ className = "h-5 w-5" }: { className?: string }) => <Loader2 className={`animate-spin ${className}`} aria-hidden />;

export function PageLoader() {
  return (
    <div className="webjal-loader flex h-64 flex-col items-center justify-center gap-5" role="status" aria-label="Loading Webjal Studios">
      <div className="webjal-orbit relative grid size-24 place-items-center" aria-hidden="true">
        <img src="/favicon.svg" alt="" className="size-14 shadow-xl shadow-brand-600/25 rounded-2xl motion-safe:animate-[webjal-float_2s_ease-in-out_infinite]" />
      </div>
      <div className="text-center" aria-hidden="true">
        <p className="text-xl font-extrabold tracking-tight">Webjal <span className="text-brand-600 dark:text-brand-300">Studios</span></p>
        <div className="mx-auto mt-3 h-1 w-24 overflow-hidden rounded-full bg-brand-100 dark:bg-night-600">
          <div className="h-full w-1/2 rounded-full bg-brand-500 motion-safe:animate-[webjal-sweep_1.2s_ease-in-out_infinite]" />
        </div>
      </div>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card mx-auto max-w-md p-8 text-center">
      <p className="font-semibold">We couldn’t load this page</p>
      <p className="muted mt-1 text-sm">{message}</p>
      {onRetry && <button className="btn-secondary mt-4" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function EmptyState({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/15">{icon}</div>}
      <p className="font-semibold">{title}</p>
      {hint && <p className="muted mt-1 max-w-sm text-sm">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Badge({ value, label }: { value: string; label?: string }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[value] ?? TONE.low}`}>{label ?? titleCase(value)}</span>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
        {subtitle && <p className="muted mt-0.5 text-sm">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Field({ label, error, hint, children, className = "" }: { label: string; error?: string; hint?: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="label">{label}</label>
      {children(id)}
      {hint && !error && <p className="muted mt-1 text-xs">{hint}</p>}
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
export const TextInput = ({ label, error, hint, className, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) => (
  <Field label={label} error={error} hint={hint} className={className}>{(id) => <input id={id} className="input" {...p} />}</Field>
);
export const SelectInput = ({ label, error, children, className, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string }) => (
  <Field label={label} error={error} className={className}>{(id) => <select id={id} className="input" {...p}>{children}</select>}</Field>
);
export const TextArea = ({ label, error, className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string }) => (
  <Field label={label} error={error} className={className}>{(id) => <textarea id={id} rows={3} className="input" {...p} />}</Field>
);

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    ref.current?.querySelector<HTMLElement>("input,select,textarea,button")?.focus();
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; prev?.focus(); };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`card flex max-h-[92vh] w-full flex-col rounded-b-none shadow-2xl sm:rounded-b-xl ${wide ? "sm:max-w-3xl" : "sm:max-w-lg"}`}>
        <div className="flex items-center justify-between border-b border-surface-line px-5 py-3.5 dark:border-night-line">
          <h2 className="text-base font-bold">{title}</h2>
          <button onClick={onClose} className="btn-ghost -mr-2 p-1.5" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-surface-line px-5 py-3 dark:border-night-line">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ title, message, confirmLabel, danger, onConfirm, onClose }: {
  title: string; message: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => Promise<void> | void; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <button className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
      <button className={danger ? "btn-danger" : "btn-primary"} disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>
        {busy && <Spinner className="h-4 w-4" />}{confirmLabel}
      </button>
    </>}>
      <p className="text-sm">{message}</p>
    </Modal>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <div className="flex items-center justify-between border-t border-surface-line px-4 py-3 text-sm dark:border-night-line">
      <span className="muted">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</span>
      <div className="flex items-center gap-1">
        <button className="btn-secondary p-1.5" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
        <span className="px-2 font-semibold">{page} / {pages}</span>
        <button className="btn-secondary p-1.5" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="-mx-1 mb-4 flex gap-1 overflow-x-auto px-1" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${value === t.id ? "bg-brand-600 text-white" : "muted hover:bg-white dark:hover:bg-night-700"}`}>
          {t.label}{t.count !== undefined && <span className={`ml-1.5 text-xs ${value === t.id ? "text-brand-100" : "text-ink-mute"}`}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export const DetailRow = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4">
    <dt className="muted w-40 shrink-0 text-xs font-semibold sm:pt-0.5">{label}</dt>
    <dd className="min-w-0 break-words text-sm">{children || <span className="text-ink-mute">—</span>}</dd>
  </div>
);
