# Webjal Studios CRM

A complete internal CRM for a digital agency, running entirely on Cloudflare (Workers + D1 + R2). React, TypeScript, Tailwind, Hono.
**Version 1.0 — all five phases complete.**

* **Deploy it:** see [DEPLOY.md](DEPLOY.md) (`npx wrangler login` then `npm run setup`)
* **Use it:** see [ADMIN-GUIDE.md](ADMIN-GUIDE.md)

## What's in it
**Sales & relationships** — leads (search, filters, history, notes, follow-ups, one-click conversion that preserves history), clients (profiles, archive, custom pricing, documents, outstanding balance).
**Delivery** — services catalogue, projects and tasks with automatic progress, documents in private R2 storage.
**Follow-ups** — interactive calendar (month/week/day/list) with drag-and-drop rescheduling, analytics, and backend reminders (15 min / 30 min / 1 hour / 1 day) plus overdue alerts via Cloudflare Cron.
**Billing** — proforma invoices, GST tax invoices (gap-free sequential numbers, locked once issued), credit/debit notes, cancellation, PDF preview/download/print, email/WhatsApp sharing, payments (partial, advance, duplicate- and race-safe), expenses, revenue vs cash vs profit.
**Insight** — dashboard, 11 reports with date/month/year filters and CSV/PDF export/print.
**Control** — Super Admin / Employee roles enforced on the server, notification centre with per-type preferences, audit log, session management, nightly backups with tested restore.

## Tests (474 automated checks)
```bash
npm run test:all        # typecheck + everything below (needs `npm run dev:api` running on a FRESH local database)
npm run test:gst        # 28 GST engine unit tests
npm run test:api        # 354 end-to-end API checks across all phases
npm run test:security   # 92 security checks (authn/authz, IDOR, injection, fuzzing, files, secret leakage, audit coverage)
```
To reset the local database: stop the server, delete `.wrangler/state`, run `npm run db:migrate:local`.
`test:security` also checks production-mode CSRF/Origin enforcement when given `PROD_URL=http://127.0.0.1:8788` (a second `wrangler dev` without `--var APP_ENV:development`).

## Security summary
* PBKDF2-SHA256 password hashing (100,000 iterations, the Workers maximum), common-password blocklist, per-account and per-IP login throttling; sessions are random tokens stored hashed, HttpOnly + Secure + SameSite=Lax, revocable, killed instantly on deactivation or password reset.
* Every route authenticated; every privileged route checks the role **on the server**; employees are scoped to assigned records (tested for IDOR and mass assignment).
* All SQL uses bound parameters; sort/filter fields are whitelisted; LIKE wildcards escaped; request bodies size-limited (1 MB JSON / 12 MB uploads) and structure-limited; CSV exports neutralise spreadsheet formulas.
* Files are private (no public URLs), type allow-listed, served as attachments with `nosniff` and a sandbox CSP.
* CSRF: SameSite cookies plus strict same-origin checks on every write in production. Security headers (CSP, HSTS, Permissions-Policy, frame protection) on the app and API.
* Money is integer paise; issuing, numbering and payments run as single atomic database batches with guards, so concurrent requests can't create gaps, duplicates or over-collection. Financial and sensitive actions are written to an append-only audit log.
* Dependencies audited (`npm audit`): the zod and react-router advisories were fixed by upgrading. Remaining reports, if any, are in dev-only tooling.
* **Not covered:** an independent penetration test, and the compliance gaps listed under GST in ADMIN-GUIDE.md. Add the WAF rate-limit rule and consider Cloudflare Access (see DEPLOY.md).

## Architecture notes
* One Worker serves the API, the React app (static assets) and the cron handler. Migrations are in `migrations/` (applied in order).
* Dates for follow-ups are stored as local business-timezone strings, so the calendar never shifts across midnight.
* The GST engine (`src/worker/lib/gst.ts`) uses BigInt intermediates and half-up rounding to the paisa; the invoice editor imports the *same* module as the server, and the server re-verifies every total on save and issue.
* PDFs are generated in the Worker with pdf-lib and bundled Noto Sans fonts. The issued PDF is frozen in R2.
* Touch devices can't drag calendar events (browser limitation); use Reschedule from the event.

## Project layout
```
src/worker/   API (Hono routes), GST engine, PDF generation, reminders, backups, middleware
src/client/   React app (pages, components)
migrations/   D1 schema, 0001–0004
scripts/      setup-cloudflare.mjs, restore-from-backup.mjs, test suites
```
