-- Aggregate, first-party site events (no identifiers in aggregate mode).
CREATE TABLE IF NOT EXISTS shipsite_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
