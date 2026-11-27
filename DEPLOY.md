# Deploying Webjal CRM

You need about 15 minutes and no server. Everything runs on your own Cloudflare account.

## Before you start

| You need | Why |
|---|---|
| A free **Cloudflare account** | Hosts the app, database and files |
| **Workers Paid plan** ($5/month) | Password hashing and PDF generation need more CPU time than the free plan's 10 ms per request allows. The free plan will show errors on login and invoice PDFs. Upgrade in *Cloudflare dashboard → Workers & Pages → Plans*. |
| **R2 enabled** (Cloudflare dashboard → R2) | Private file storage. It has a generous free tier but asks for a payment method. |
| **Node.js 20+** on your computer | To run the setup commands |

## Deploy (first time)

```bash
npm install
npx wrangler login     # opens your browser to authorise
npm run setup          # does everything below, automatically
```

`npm run setup` will:
1. create the D1 database and write its id into `wrangler.jsonc`
2. create the private R2 bucket `webjal-crm-files`
3. create all database tables (migrations `0001`–`0004`)
4. build and deploy the app
5. generate a one-time **setup key** and print it — **copy it now**, it is shown only once

Then open the `*.workers.dev` address it prints:
1. Create the Super Admin account (your name, email, a strong password, and the setup key).
2. **Settings → Business & invoicing:** enter your GSTIN, state, address, logo and bank details. Tax invoices can't be issued until this is done.
3. **Settings → Employees:** add your team.
4. Optional but recommended: `npx wrangler secret delete SETUP_KEY` (the setup screen closes by itself once the first admin exists).

> `npm run setup -- --dry-run` previews the steps without changing anything. It is safe to re-run.
> Prefer to do it by hand? The same steps are: `wrangler d1 create webjal-crm` → paste the id into `wrangler.jsonc` → `wrangler r2 bucket create webjal-crm-files` → `npm run db:migrate:remote` → `wrangler secret put SETUP_KEY` → `npm run deploy`.

## Updating to a newer version

```bash
npm install
npm run db:migrate:remote   # applies only new migrations
npm run deploy
```
Take a backup first (Settings → Backups → Back up now).

## Custom domain (recommended)

Cloudflare dashboard → **Workers & Pages → webjal-crm → Settings → Domains & Routes → Add → Custom domain**, e.g. `crm.yourdomain.com` (the domain must be on Cloudflare DNS). HTTPS is automatic.

## Email reminders and invoice emails (optional)

In-app reminders work without this. To also send email:
1. Create a free account at [resend.com](https://resend.com), verify your sending domain, create an API key.
2. ```bash
   npx wrangler secret put RESEND_API_KEY
   ```
3. In `wrangler.jsonc` under `"vars"` add:
   ```
   "EMAIL_FROM": "Webjal CRM <crm@yourdomain.com>",
   "APP_URL": "https://crm.yourdomain.com"
   ```
4. `npm run deploy`, then Settings → Follow-ups → tick "Also send reminders by email".

## Strongly recommended hardening (5 minutes, free)

1. **Rate-limit sign-in at the edge.** Cloudflare → your domain → *Security → WAF → Rate limiting rules → Create*: URI path equals `/api/auth/login`, 10 requests per 1 minute per IP → Block for 10 minutes. (The app also limits attempts itself.)
2. **Put the app behind Cloudflare Access** (*Zero Trust → Access → Applications*): only your team's email addresses can even reach the login page. Free for up to 50 users.
3. Turn on **two-step verification** on your Cloudflare account — it controls everything above.

## Production checklist

- [ ] Workers Paid plan active, R2 enabled
- [ ] `npm run setup` completed; setup key saved in a password manager, then deleted from Cloudflare
- [ ] Super Admin created with a strong, unique password
- [ ] Business profile complete: GSTIN, state, address, bank details, logo
- [ ] Invoice prefixes and default terms reviewed; **SAC codes and GST rates on each service confirmed with your CA**
- [ ] A test invoice created, issued, previewed as PDF, and cancelled
- [ ] Employees added with the Employee role (not Super Admin)
- [ ] Custom domain connected (optional)
- [ ] WAF rate-limit rule and/or Cloudflare Access enabled
- [ ] A manual backup taken (Settings → Backups) and downloaded to a safe place
- [ ] Reminders tested: schedule a follow-up 10 minutes ahead and confirm the bell notification arrives

## Backups and restore

* **Automatic:** a full copy of all records is saved nightly (≈2 AM IST) to private storage; the last 30 are kept. See Settings → Backups.
* **Manual:** Settings → Backups → Back up now, then Download. Files contain all data including password hashes — store them privately.
* **D1 Time Travel:** Cloudflare keeps 30 days of point-in-time history of the database. Restore with
  `npx wrangler d1 time-travel restore webjal-crm --timestamp=<ISO time>`.
* **Restore from a backup file** (replaces all data, signs everyone out):
  ```bash
  node scripts/restore-from-backup.mjs webjal-backup-XXXX.json.gz > restore.sql
  npx wrangler d1 execute webjal-crm --remote --file restore.sql
  ```
  This round trip is tested: every table and the calculated invoice balances match after restoring into an empty database. Uploaded files (R2) are not part of the database backup; they stay in the bucket.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| "Worker exceeded CPU time limit" at login or on PDFs | Workers Paid plan not active |
| Setup says "R2 bucket" error | R2 isn't enabled on the account yet |
| Login page loops / "session expired" immediately | Opening the site over plain `http://`. The cookie is Secure, so use the `https://` address |
| "Cross-origin request blocked" | Using a custom domain not yet attached to this Worker, or calling the API from another site |
| Reminders not arriving | Cron trigger is created on deploy; check *Workers → webjal-crm → Settings → Triggers*, and Settings → Follow-ups → timezone |
| Can't issue an invoice | Business GSTIN/state/address missing, a line has no SAC code, or the invoice date is in the future / before the last issued invoice |
| Need logs | `npx wrangler tail` |

## Running locally (development)

```bash
npm install
cp .dev.vars.example .dev.vars    # sets a local SETUP_KEY
npm run db:migrate:local
npm run build                     # the Worker serves the built UI
npm run dev:api                   # http://127.0.0.1:8787  (development mode: no Secure cookies)
```
