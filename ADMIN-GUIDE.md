# Webjal CRM — Admin guide

## Roles
* **Super Admin** — everything: finance, invoices, payments, expenses, reports, settings, team, backups.
* **Employee** — works only on what is assigned to them: their leads, projects, tasks and follow-ups. They never see invoices, payments, expenses, reports or client tax/billing details.
(Settings → Roles & permissions shows the full table. Permissions are enforced on the server, not just hidden in the interface.)

## A typical day
1. **Dashboard** — today's and overdue follow-ups, new leads, money outstanding.
2. **Leads → Add lead** — record the enquiry, assign it, set a next follow-up date. Each lead keeps a full history of notes, status changes and calls.
3. **Follow-ups** — calendar (month / week / day / list). Drag an event to another day to reschedule. Click a date to add one. Completed follow-ups stay in the history; you can schedule the next one while completing.
4. **Convert to client** when a lead says yes. The lead's history moves with them and nothing is duplicated.
5. **Projects** — create from the client page, assign an employee, add tasks (progress updates automatically), upload documents.

## Billing, step by step
1. *(One-off)* Settings → Business & invoicing: GSTIN, state, address, bank details, logo.
2. **Proforma invoice** (optional) — a quote. Marked clearly as "not a tax invoice". Record any advance against it.
3. **Convert to tax invoice** → creates a *draft*. Review it, then **Issue**. Issuing assigns the legal number (e.g. `INV/26-27/0001`), freezes the invoice, and stores the PDF. **An issued invoice can never be edited or deleted.**
4. **Mistake or change after issuing?**
   * Reduce the amount → **Credit note**. Increase it → **Debit note**.
   * Wrong client / invoice raised by mistake and nothing paid → **Cancel invoice** (the number stays on record, never reused).
   * Payment recorded wrongly → **Void** it (with a reason), then re-record correctly.
5. **Record payment** as money arrives. Partial payments are fine; the balance updates itself. The same payment can't be recorded twice, and you can't collect more than is owed.
6. **Payments → Outstanding balances** shows who owes what.

## Month-end routine
* Reports → **Outstanding payments** — chase these.
* Reports → **Monthly revenue** and **Estimated profit** — export to CSV/PDF for your CA.
* Expenses — make sure everything for the month is entered, with receipts.
* Settings → Backups — download a backup.

## Understanding the money numbers
* **Revenue** = value of issued tax invoices *excluding GST*, after credit/debit notes. It's what you earned, whether or not you've been paid.
* **Cash received** = payments actually recorded, *including GST*. Part of it belongs to the government.
* **Estimated profit** = revenue − expenses. A guide only: it ignores GST input credit, income tax and unpaid invoices.

## GST — important
This system produces GST-compliant *documents* (sequential numbers, CGST/SGST vs IGST, SAC codes, credit/debit notes, no silent edits) but is **not** a GST filing tool. It does **not** generate e-invoices (IRN/QR via the government portal, mandatory above the turnover threshold), GSTR-1/3B returns, or handle TDS/TCS or the composition scheme. Confirm default SAC codes and GST rates with your CA.

## Staff changes
Settings → Employees: **Edit → untick "active"** to remove access instantly (they're signed out at once; their history stays). **Reset password** signs them out everywhere.

## Security habits
Unique strong passwords; sign out other devices in Settings → Profile if a laptop is lost; review Settings → Audit log occasionally — every sign-in, invoice, payment, export and setting change is recorded there.
