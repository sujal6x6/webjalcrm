-- Phase 2: reminders, per-client pricing, notification preferences

ALTER TABLE followups ADD COLUMN reminder_sent_at TEXT;
ALTER TABLE users ADD COLUMN notify_email INTEGER NOT NULL DEFAULT 1 CHECK (notify_email IN (0,1));
CREATE INDEX idx_followups_open ON followups(status, due_date);

CREATE TABLE client_prices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  price INTEGER NOT NULL CHECK (price >= 0),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (client_id, service_id)
);

INSERT OR IGNORE INTO business_settings (key, value) VALUES
  ('email_reminders','1'),
  ('overdue_alerts','1'),
  ('default_reminder_time','09:00');
