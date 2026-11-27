import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppContext, Env } from "./types";
import { bodyLimit, floodGuard, requireAuth, sameOrigin, securityHeaders } from "./middleware";
import auth from "./routes/auth";
import users from "./routes/users";
import leads from "./routes/leads";
import clients from "./routes/clients";
import followups from "./routes/followups";
import dashboard from "./routes/dashboard";
import misc from "./routes/misc";
import services from "./routes/services";
import projects from "./routes/projects";
import documents from "./routes/documents";
import notifications from "./routes/notifications";
import settings from "./routes/settings";
import business from "./routes/business";
import proforma from "./routes/proforma";
import taxInvoices from "./routes/tax-invoices";
import payments from "./routes/payments";
import expenses from "./routes/expenses";
import reports from "./routes/reports";
import admin from "./routes/admin";
import { runDailyChecks, runReminders } from "./lib/reminders";
import { maybeScheduledBackup } from "./lib/backup";

const app = new Hono<AppContext>();

app.use("/api/*", securityHeaders, floodGuard, sameOrigin, bodyLimit);
app.route("/api/auth", auth);

// Everything below requires a valid session; role checks are enforced per route on the server.
app.use("/api/*", requireAuth);
app.route("/api/users", users);
app.route("/api/leads", leads);
app.route("/api/clients", clients);
app.route("/api/followups", followups);
app.route("/api/dashboard", dashboard);
app.route("/api/services", services);
app.route("/api/projects", projects);
app.route("/api/documents", documents);
app.route("/api/notifications", notifications);
app.route("/api/settings", settings);
app.route("/api/business", business);
app.route("/api/proforma", proforma);
app.route("/api/tax-invoices", taxInvoices);
app.route("/api/payments", payments);
app.route("/api/expenses", expenses);
app.route("/api/reports", reports);
app.route("/api/admin", admin);
app.route("/api", misc);

app.notFound((c) => (c.req.path.startsWith("/api/") ? c.json({ error: "Not found" }, 404) : c.env.ASSETS.fetch(c.req.raw)));

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return err.res ?? c.json({ error: err.message }, err.status);
  }
  console.error("Unhandled error", err);
  return c.json({ error: "Something went wrong on our side. Please try again." }, 500);
});

export default {
  fetch: app.fetch,
  // Cron entry point (every minute): housekeeping + follow-up reminders and overdue alerts.
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil((async () => {
      const now = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
        env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(Math.floor(Date.now() / 1000) - 86400),
      ]);
      try { await runReminders(env); } catch (e) { console.error("Reminder run failed", e); }
      // Heavier checks and the nightly backup need not run every minute.
      const min = new Date().getUTCMinutes();
      if (min % 10 === 0) {
        try { await runDailyChecks(env); } catch (e) { console.error("Daily checks failed", e); }
        try { await maybeScheduledBackup(env); } catch (e) { console.error("Backup failed", e); }
      }
    })());
  },
} satisfies ExportedHandler<Env>;
