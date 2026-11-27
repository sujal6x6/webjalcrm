-- Webjal Studios CRM — initial schema
-- Conventions: money = INTEGER paise (1 INR = 100 paise); timestamps = UTC ISO-8601 TEXT;
-- date-only business fields (due dates, invoice dates) = 'YYYY-MM-DD' in the business timezone.

PRAGMA foreign_keys = ON;

-- ───────────── Access control ─────────────
CREATE TABLE roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE CHECK (name IN ('super_admin','employee')),
  label TEXT NOT NULL,
  description TEXT
);
INSERT INTO roles (name, label, description) VALUES
  ('super_admin','Super Admin','Full access to every module, finances and settings'),
  ('employee','Employee','Assigned leads, assigned projects, follow-ups and tasks');

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role_id INTEGER NOT NULL REFERENCES roles(id),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('light','dark','system')),
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

-- ───────────── Services ─────────────
CREATE TABLE services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT,
  default_price INTEGER NOT NULL DEFAULT 0 CHECK (default_price >= 0),
  billing_type TEXT NOT NULL DEFAULT 'one_time' CHECK (billing_type IN ('one_time','monthly','quarterly','yearly')),
  tax_rate REAL NOT NULL DEFAULT 18 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  sac_code TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Default catalogue. Prices start at 0 so nothing is invoiced at an assumed price;
-- SAC 998314 (IT design & development) / 998313 (IT consulting) / 998365 (online advertising) are
-- common defaults — verify with your CA. All editable in the app.
INSERT INTO services (name, description, billing_type, tax_rate, sac_code) VALUES
  ('Website Development','Custom website design and development','one_time',18,'998314'),
  ('Website Redesign','Redesign of an existing website','one_time',18,'998314'),
  ('Website Hosting','Managed website hosting','yearly',18,'998315'),
  ('Basic SEO','Foundational on-page SEO','monthly',18,'998313'),
  ('Advanced SEO','Advanced on-page, off-page and technical SEO','monthly',18,'998313'),
  ('Local SEO','Local search and Google Business optimisation','monthly',18,'998313'),
  ('Digital Marketing','Paid and organic digital marketing','monthly',18,'998365'),
  ('Social Media Management','Social media content and management','monthly',18,'998365'),
  ('Website Maintenance','Updates, backups and support','monthly',18,'998315'),
  ('Custom Software Development','Bespoke software development','one_time',18,'998314'),
  ('CRM Development','Custom CRM design and development','one_time',18,'998314'),
  ('AI Automation','AI workflow and automation solutions','one_time',18,'998314');

-- ───────────── Leads & Clients ─────────────
CREATE TABLE leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  business_name TEXT,
  phone TEXT,
  email TEXT COLLATE NOCASE,
  website TEXT,
  business_category TEXT,
  source TEXT,
  service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
  estimated_budget INTEGER CHECK (estimated_budget IS NULL OR estimated_budget >= 0),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','urgent')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','interested','proposal_sent','negotiation','converted','lost')),
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  next_followup_date TEXT,
  notes TEXT,
  lost_reason TEXT,
  converted_client_id INTEGER,
  converted_at TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_leads_status ON leads(status);
CREATE INDEX idx_leads_assigned ON leads(assigned_to);
CREATE INDEX idx_leads_source ON leads(source);
CREATE INDEX idx_leads_service ON leads(service_id);
CREATE INDEX idx_leads_created ON leads(created_at);

CREATE TABLE clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  business_name TEXT,
  contact_person TEXT,
  phone TEXT,
  email TEXT COLLATE NOCASE,
  website TEXT,
  business_category TEXT,
  billing_address TEXT,
  city TEXT,
  state TEXT,
  state_code TEXT,
  pin_code TEXT,
  gstin TEXT,
  client_type TEXT NOT NULL DEFAULT 'business' CHECK (client_type IN ('business','individual')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','archived')),
  notes TEXT,
  source_lead_id INTEGER UNIQUE REFERENCES leads(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_clients_status ON clients(status);
CREATE INDEX idx_clients_name ON clients(name);

-- ───────────── Projects ─────────────
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
  project_value INTEGER NOT NULL DEFAULT 0 CHECK (project_value >= 0),
  start_date TEXT,
  expected_completion_date TEXT,
  completed_at TEXT,
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','waiting_for_client','under_review','completed','on_hold')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','partial','paid')),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  description TEXT,
  internal_notes TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_projects_client ON projects(client_id);
CREATE INDEX idx_projects_status ON projects(status);
CREATE INDEX idx_projects_assigned ON projects(assigned_to);

CREATE TABLE project_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','done')),
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  due_date TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_tasks_project ON project_tasks(project_id);

-- ───────────── Follow-ups ─────────────
-- Local date/time in the business timezone so calendar views never shift across midnight.
CREATE TABLE followups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER REFERENCES leads(id) ON DELETE CASCADE,
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  contact_person TEXT,
  company_name TEXT,
  phone TEXT,
  title TEXT NOT NULL,
  description TEXT,
  due_date TEXT NOT NULL,
  due_time TEXT,
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  type TEXT NOT NULL DEFAULT 'general' CHECK (type IN ('phone_call','whatsapp','email','meeting','website_discussion','payment_reminder','proposal_discussion','general')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','urgent')),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','pending','completed','rescheduled','cancelled')),
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reminder_minutes INTEGER,
  notes TEXT,
  outcome TEXT,
  completed_at TEXT,
  completed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','lead_field')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((lead_id IS NULL) <> (client_id IS NULL))
);
CREATE INDEX idx_followups_due ON followups(due_date, status);
CREATE INDEX idx_followups_lead ON followups(lead_id);
CREATE INDEX idx_followups_client ON followups(client_id);
CREATE INDEX idx_followups_assigned ON followups(assigned_to);

-- ───────────── Invoicing & payments (used from Phase 3) ─────────────
CREATE TABLE invoice_sequences (
  doc_type TEXT NOT NULL CHECK (doc_type IN ('proforma','tax_invoice','credit_note','debit_note')),
  fiscal_year TEXT NOT NULL,
  last_number INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (doc_type, fiscal_year)
);

CREATE TABLE proforma_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  issue_date TEXT NOT NULL,
  valid_until TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','expired','cancelled','converted')),
  supply_type TEXT NOT NULL DEFAULT 'intra' CHECK (supply_type IN ('intra','inter')),
  place_of_supply TEXT,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount_total INTEGER NOT NULL DEFAULT 0,
  taxable_total INTEGER NOT NULL DEFAULT 0,
  cgst_total INTEGER NOT NULL DEFAULT 0,
  sgst_total INTEGER NOT NULL DEFAULT 0,
  igst_total INTEGER NOT NULL DEFAULT 0,
  tax_total INTEGER NOT NULL DEFAULT 0,
  grand_total INTEGER NOT NULL DEFAULT 0,
  payment_terms TEXT,
  notes TEXT,
  converted_tax_invoice_id INTEGER,
  pdf_key TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_proforma_client ON proforma_invoices(client_id);

CREATE TABLE proforma_invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES proforma_invoices(id) ON DELETE CASCADE,
  service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  sac_code TEXT,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_rate REAL NOT NULL DEFAULT 0,
  tax_treatment TEXT NOT NULL DEFAULT 'taxable' CHECK (tax_treatment IN ('taxable','exempt','zero_rated')),
  taxable_value INTEGER NOT NULL DEFAULT 0,
  tax_amount INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_proforma_items_invoice ON proforma_invoice_items(invoice_id);

CREATE TABLE tax_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  proforma_invoice_id INTEGER REFERENCES proforma_invoices(id) ON DELETE SET NULL,
  invoice_date TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','cancelled')),
  supply_type TEXT NOT NULL DEFAULT 'intra' CHECK (supply_type IN ('intra','inter')),
  place_of_supply TEXT,
  place_of_supply_code TEXT,
  customer_snapshot TEXT,
  supplier_snapshot TEXT,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount_total INTEGER NOT NULL DEFAULT 0,
  taxable_total INTEGER NOT NULL DEFAULT 0,
  cgst_total INTEGER NOT NULL DEFAULT 0,
  sgst_total INTEGER NOT NULL DEFAULT 0,
  igst_total INTEGER NOT NULL DEFAULT 0,
  tax_total INTEGER NOT NULL DEFAULT 0,
  round_off INTEGER NOT NULL DEFAULT 0,
  grand_total INTEGER NOT NULL DEFAULT 0,
  amount_paid INTEGER NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','partial','paid')),
  amount_in_words TEXT,
  terms TEXT,
  notes TEXT,
  finalized_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  pdf_key TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_tax_invoices_client ON tax_invoices(client_id);
CREATE INDEX idx_tax_invoices_date ON tax_invoices(invoice_date);
CREATE INDEX idx_tax_invoices_status ON tax_invoices(status, payment_status);

CREATE TABLE tax_invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES tax_invoices(id) ON DELETE CASCADE,
  service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  sac_code TEXT,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_rate REAL NOT NULL DEFAULT 0,
  tax_treatment TEXT NOT NULL DEFAULT 'taxable' CHECK (tax_treatment IN ('taxable','exempt','zero_rated')),
  taxable_value INTEGER NOT NULL DEFAULT 0,
  cgst INTEGER NOT NULL DEFAULT 0,
  sgst INTEGER NOT NULL DEFAULT 0,
  igst INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_tax_items_invoice ON tax_invoice_items(invoice_id);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  tax_invoice_id INTEGER REFERENCES tax_invoices(id) ON DELETE RESTRICT,
  proforma_invoice_id INTEGER REFERENCES proforma_invoices(id) ON DELETE RESTRICT,
  amount INTEGER NOT NULL CHECK (amount > 0),
  payment_date TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('upi','bank_transfer','cash','other')),
  transaction_id TEXT,
  idempotency_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded','void')),
  void_reason TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (tax_invoice_id IS NOT NULL OR proforma_invoice_id IS NOT NULL)
);
CREATE INDEX idx_payments_client ON payments(client_id);
CREATE INDEX idx_payments_invoice ON payments(tax_invoice_id);
CREATE INDEX idx_payments_date ON payments(payment_date);
-- Same transaction ID + method + invoice can only be recorded once (blocks accidental double entry).
CREATE UNIQUE INDEX uq_payments_txn ON payments(tax_invoice_id, method, transaction_id)
  WHERE transaction_id IS NOT NULL AND status = 'recorded';

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  expense_date TEXT NOT NULL,
  payment_method TEXT CHECK (payment_method IN ('upi','bank_transfer','cash','card','other')),
  vendor TEXT,
  receipt_key TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_expenses_date ON expenses(expense_date);

-- ───────────── Cross-cutting ─────────────
CREATE TABLE documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('client','project','lead','expense','invoice','business')),
  entity_id INTEGER,
  file_name TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  content_type TEXT,
  size_bytes INTEGER,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_documents_entity ON documents(entity_type, entity_id);

CREATE TABLE activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('lead','client','project','invoice','payment','followup','expense')),
  entity_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_activities_entity ON activities(entity_type, entity_id, created_at);
CREATE INDEX idx_activities_recent ON activities(created_at);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  dedupe_key TEXT,
  is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_notifications_user ON notifications(user_id, is_read, created_at);
CREATE UNIQUE INDEX uq_notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE business_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO business_settings (key, value) VALUES
  ('agency_name','Webjal Studios'),
  ('timezone','Asia/Kolkata'),
  ('default_reminder_minutes','30'),
  ('default_followup_duration','30'),
  ('proforma_prefix','PI'),
  ('tax_invoice_prefix','INV');

CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id INTEGER,
  details TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX idx_audit_created ON audit_logs(created_at);
