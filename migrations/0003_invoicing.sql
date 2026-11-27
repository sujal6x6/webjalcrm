-- Phase 3: credit/debit notes, invoice balances, finance settings

-- Credit notes (reduce) and debit notes (increase) against an issued tax invoice.
CREATE TABLE credit_debit_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_type TEXT NOT NULL CHECK (note_type IN ('credit','debit')),
  note_number TEXT NOT NULL UNIQUE,
  tax_invoice_id INTEGER NOT NULL REFERENCES tax_invoices(id) ON DELETE RESTRICT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  note_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  supply_type TEXT NOT NULL CHECK (supply_type IN ('intra','inter')),
  taxable_total INTEGER NOT NULL DEFAULT 0,
  cgst_total INTEGER NOT NULL DEFAULT 0,
  sgst_total INTEGER NOT NULL DEFAULT 0,
  igst_total INTEGER NOT NULL DEFAULT 0,
  tax_total INTEGER NOT NULL DEFAULT 0,
  grand_total INTEGER NOT NULL DEFAULT 0,
  amount_in_words TEXT,
  pdf_key TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_notes_invoice ON credit_debit_notes(tax_invoice_id);
CREATE INDEX idx_notes_client ON credit_debit_notes(client_id);

CREATE TABLE credit_debit_note_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES credit_debit_notes(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  sac_code TEXT,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  discount INTEGER NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0,
  tax_treatment TEXT NOT NULL DEFAULT 'taxable' CHECK (tax_treatment IN ('taxable','exempt','zero_rated')),
  taxable_value INTEGER NOT NULL DEFAULT 0,
  cgst INTEGER NOT NULL DEFAULT 0,
  sgst INTEGER NOT NULL DEFAULT 0,
  igst INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_note_items_note ON credit_debit_note_items(note_id);

-- Net effect of notes on an invoice (credit = negative). Maintained in the same batch that issues a note.
ALTER TABLE tax_invoices ADD COLUMN adjustment_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tax_invoices ADD COLUMN adjustment_taxable INTEGER NOT NULL DEFAULT 0;
-- What the client still owes: invoice value + notes - payments received.
ALTER TABLE tax_invoices ADD COLUMN balance INTEGER GENERATED ALWAYS AS (grand_total + adjustment_total - amount_paid) VIRTUAL;

ALTER TABLE tax_invoices ADD COLUMN payment_terms TEXT;
ALTER TABLE proforma_invoices ADD COLUMN terms TEXT;
ALTER TABLE tax_invoices ADD COLUMN reverse_charge INTEGER NOT NULL DEFAULT 0;
ALTER TABLE proforma_invoices ADD COLUMN customer_snapshot TEXT;
ALTER TABLE proforma_invoices ADD COLUMN round_off INTEGER NOT NULL DEFAULT 0;

CREATE INDEX idx_payments_proforma ON payments(proforma_invoice_id);

INSERT OR IGNORE INTO business_settings (key, value) VALUES
  ('credit_note_prefix','CN'),
  ('debit_note_prefix','DN'),
  ('round_off_invoice','1'),
  ('default_payment_terms','Payment due within 7 days of invoice date.'),
  ('proforma_validity_days','15'),
  ('default_invoice_terms','1. Payment is due by the due date shown.\n2. Work on projects begins after receipt of the agreed advance.\n3. Subject to local jurisdiction.');
