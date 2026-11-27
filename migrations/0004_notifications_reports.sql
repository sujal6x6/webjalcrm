-- Phase 4: per-user notification preferences, report/audit indexes

CREATE TABLE notification_preferences (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  in_app INTEGER NOT NULL DEFAULT 1 CHECK (in_app IN (0,1)),
  email INTEGER NOT NULL DEFAULT 1 CHECK (email IN (0,1)),
  PRIMARY KEY (user_id, type)
);

CREATE INDEX idx_audit_action ON audit_logs(action);
CREATE INDEX idx_audit_user ON audit_logs(user_id, created_at);
CREATE INDEX idx_notifications_type ON notifications(user_id, type);
CREATE INDEX idx_invoices_due ON tax_invoices(due_date) WHERE status = 'issued';
CREATE INDEX idx_projects_deadline ON projects(expected_completion_date) WHERE status NOT IN ('completed','on_hold');
