CREATE TABLE stored_files (
  key TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  content_type TEXT,
  metadata TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE stored_file_chunks (
  key TEXT NOT NULL REFERENCES stored_files(key) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (key, position)
);
