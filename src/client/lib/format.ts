export const inr = (paise: number | null | undefined): string => {
  if (paise == null) return "—";
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: Number.isInteger(rupees) ? 0 : 2 }).format(rupees);
};
export const inrCompact = (paise: number): string => {
  const r = paise / 100;
  if (r >= 1e7) return `₹${(r / 1e7).toFixed(1)}Cr`;
  if (r >= 1e5) return `₹${(r / 1e5).toFixed(1)}L`;
  if (r >= 1e3) return `₹${(r / 1e3).toFixed(0)}K`;
  return `₹${r.toFixed(0)}`;
};
export const toPaise = (rupees: string): number | null => {
  const t = rupees.replace(/,/g, "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
export const toRupees = (paise: number | null | undefined): string => (paise == null ? "" : String(paise / 100));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const fmtDate = (d: string | null | undefined): string => {
  if (!d) return "—";
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  return `${day} ${MONTHS[m - 1]} ${y}`;
};
export const monthLabel = (ym: string): string => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;
export const fmtTime = (t: string | null | undefined): string => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};
export const fmtDateTime = (iso: string): string =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
export const timeAgo = (iso: string): string => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  if (s < 604800) return `${Math.floor(s / 86400)} d ago`;
  return fmtDate(iso);
};

export const titleCase = (s: string) => s.replace(/_/g, " ").replace(/^./, (m) => m.toUpperCase());

export const LEAD_STATUSES = ["new", "contacted", "interested", "proposal_sent", "negotiation", "converted", "lost"];
export const PRIORITIES = ["low", "medium", "high", "urgent"];
export const FOLLOWUP_TYPES = ["phone_call", "whatsapp", "email", "meeting", "website_discussion", "payment_reminder", "proposal_discussion", "general"];
export const REMINDERS: [number, string][] = [[15, "15 minutes before"], [30, "30 minutes before"], [60, "1 hour before"], [1440, "1 day before"]];

export const TONE: Record<string, string> = {
  new: "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  contacted: "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  interested: "bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300",
  proposal_sent: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  negotiation: "bg-orange-50 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
  converted: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  lost: "bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300",
  low: "bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300",
  medium: "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  high: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  urgent: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  active: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  inactive: "bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300",
  archived: "bg-slate-100 text-slate-500 dark:bg-slate-500/20 dark:text-slate-400",
  scheduled: "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  pending: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  completed: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  cancelled: "bg-slate-100 text-slate-500 dark:bg-slate-500/20 dark:text-slate-400",
  rescheduled: "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  overdue: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  unpaid: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  partial: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  paid: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  super_admin: "bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300",
  employee: "bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300",
};
export const INDIAN_STATES = ["Andhra Pradesh","Arunachal Pradesh","Assam","Bihar","Chhattisgarh","Goa","Gujarat","Haryana","Himachal Pradesh","Jharkhand","Karnataka","Kerala","Madhya Pradesh","Maharashtra","Manipur","Meghalaya","Mizoram","Nagaland","Odisha","Punjab","Rajasthan","Sikkim","Tamil Nadu","Telangana","Tripura","Uttar Pradesh","Uttarakhand","West Bengal","Andaman and Nicobar Islands","Chandigarh","Dadra and Nagar Haveli and Daman and Diu","Delhi","Jammu and Kashmir","Ladakh","Lakshadweep","Puducherry"];

export const PROJECT_STATUSES = ["not_started", "in_progress", "waiting_for_client", "under_review", "completed", "on_hold"];
Object.assign(TONE, {
  not_started: "bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300",
  in_progress: "bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300",
  waiting_for_client: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  under_review: "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  on_hold: "bg-orange-50 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
  todo: "bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300",
  done: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
});
export const BILLING: Record<string, string> = { one_time: "One-time", monthly: "Monthly", quarterly: "Quarterly", yearly: "Yearly" };
export const addDaysStr = (date: string, n: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const todayStr = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export const GST_RATES = [0, 5, 12, 18, 28];
export const METHODS: Record<string, string> = { upi: "UPI", bank_transfer: "Bank transfer", cash: "Cash", other: "Other", card: "Card" };
