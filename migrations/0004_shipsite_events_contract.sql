-- Contract for POST /api/_site/events (owner-accounts.md, Analytics):
-- shipsite_events (id TEXT PRIMARY KEY, name TEXT, path TEXT, props TEXT, occurred_at TEXT, sid TEXT)
-- with id = 'evt_' + 16 lowercase hex and an index on occurred_at. Preserve any existing rows.
ALTER TABLE shipsite_events RENAME TO shipsite_events_legacy;

CREATE TABLE shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
  sid TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred_at ON shipsite_events (occurred_at);

INSERT INTO shipsite_events (id, name, path, props, occurred_at, created_at)
SELECT
  'evt_' || lower(hex(randomblob(8))),
  name,
  COALESCE(path, '/'),
  props,
  COALESCE(created_at, datetime('now')),
  COALESCE(created_at, datetime('now'))
FROM shipsite_events_legacy;

DROP TABLE shipsite_events_legacy;
