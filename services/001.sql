CREATE TABLE IF NOT EXISTS pool (
  subject TEXT PRIMARY KEY,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS review (
  subject TEXT NOT NULL,
  id TEXT NOT NULL,
  location TEXT NOT NULL,
  reason TEXT NOT NULL,
  PRIMARY KEY (subject, id, reason)
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS by_owner ON sessions(owner);
PRAGMA user_version = 1;
