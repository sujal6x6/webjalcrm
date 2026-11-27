#!/usr/bin/env node
// Turns a Webjal CRM backup (.json.gz from Settings → Backups) into a SQL file you can load into D1.
//
//   node scripts/restore-from-backup.mjs webjal-backup-2026-11-26T....json.gz > restore.sql
//   npx wrangler d1 execute webjal-crm --remote --file restore.sql        # or --local
//
// The restore REPLACES every business table with the backup's contents and signs everyone out.
// Run it against a database that already has the migrations applied. Take a fresh backup first if unsure.
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) { console.error("Usage: node scripts/restore-from-backup.mjs <backup.json.gz> > restore.sql"); process.exit(1); }
const raw = readFileSync(file);
const dump = JSON.parse((file.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8"));
if (dump.version !== 1 || !dump.tables) { console.error("Not a Webjal CRM backup file."); process.exit(1); }

// Children first, so RESTRICT foreign keys never block the clean-out.
const DELETE_ORDER = ["payments", "tax_invoice_items", "credit_debit_note_items", "credit_debit_notes", "tax_invoices", "proforma_invoice_items", "proforma_invoices", "invoice_sequences", "expenses", "client_prices",
  "project_tasks", "projects", "followups", "activities", "notifications", "notification_preferences", "documents", "sessions", "rate_limits", "clients", "leads", "services", "audit_logs", "business_settings", "users", "roles"];
const known = new Set(DELETE_ORDER);
const tables = Object.keys(dump.tables);
const order = [...DELETE_ORDER.filter((t) => t in dump.tables || ["sessions", "rate_limits"].includes(t)), ...tables.filter((t) => !known.has(t))];

const lit = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? (Number.isFinite(v) ? String(v) : "NULL") : typeof v === "boolean" ? (v ? "1" : "0") : `'${String(v).replace(/'/g, "''")}'`);
const out = [`-- Restore from ${file} (created ${dump.created_at}). Replaces all business data.`, "PRAGMA defer_foreign_keys = on;"];
for (const t of order) out.push(`DELETE FROM "${t}";`);
for (const t of [...order].reverse()) {
  const rows = dump.tables[t]; if (!rows?.length) continue;
  const cols = Object.keys(rows[0]);
  for (const row of rows) out.push(`INSERT INTO "${t}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map((c) => lit(row[c])).join(", ")});`);
}
console.log(out.join("\n"));
console.error(`Wrote restore SQL for ${tables.length} tables, ${tables.reduce((n, t) => n + dump.tables[t].length, 0)} rows.`);
