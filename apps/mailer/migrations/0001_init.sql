CREATE TABLE subscriber (
  email TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,      -- in the confirm and unsubscribe links
  asked_at INTEGER NOT NULL,       -- when the last confirmation email was sent
  confirmed_at INTEGER             -- null until they click it; only then do they get anything else
);
CREATE TABLE announced (post_id TEXT PRIMARY KEY, at INTEGER NOT NULL);
-- One row per person and evening. Goes away with the subscriber
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL REFERENCES subscriber(email) ON DELETE CASCADE,
  posts TEXT NOT NULL,             -- JSON
  tries INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER
);
