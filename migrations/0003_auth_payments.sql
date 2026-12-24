-- Platform auth module (lib/shipsite-auth.mjs) owns shipsite_sessions; this
-- migration only guarantees the table for the site's own session routes, plus
-- the payment dedupe table and the order money columns fulfillStripeEvent writes.
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_sub TEXT NOT NULL,
  user_email TEXT NOT NULL,
  user_name TEXT,
  user_picture TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_token ON shipsite_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_email ON shipsite_sessions(user_email);

CREATE TABLE IF NOT EXISTS shipsite_processed_events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  processed_at TEXT NOT NULL
);

ALTER TABLE orders ADD COLUMN stripe_session_id TEXT;
ALTER TABLE orders ADD COLUMN amount_usd REAL;
ALTER TABLE orders ADD COLUMN currency TEXT;
ALTER TABLE orders ADD COLUMN livemode INTEGER;
ALTER TABLE orders ADD COLUMN interval TEXT;
