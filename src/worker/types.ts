export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  FILES: R2Bucket;
  RESEND_API_KEY?: string; // optional: enables email reminders
  EMAIL_FROM?: string;     // e.g. "Webjal CRM <crm@yourdomain.com>"
  APP_URL?: string;        // e.g. https://crm.yourdomain.com (used in email links)
  APP_ENV?: string;
  SETUP_KEY?: string;
}

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  theme: "light" | "dark" | "system";
  notify_email: number;
  role: "super_admin" | "employee";
}

export type AppContext = {
  Bindings: Env;
  Variables: { user: SessionUser };
};
