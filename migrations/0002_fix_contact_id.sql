-- The site's ids are 20 characters ("msg_" + 16 hex; "evt_" + 16 hex), while
-- 0001 declared shipsite_contact_messages.id INTEGER PRIMARY KEY AUTOINCREMENT
-- and no path column, so the contact insert failed and no row ever reached the
-- table. The tables an earlier hand already created with those rules are kept
-- and adjusted instead of rebuilt (a rebuild lost 0001's own index once).
ALTER TABLE shipsite_contact_messages ADD COLUMN path TEXT;

CREATE TABLE IF NOT EXISTS shipsite_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
