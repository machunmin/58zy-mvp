CREATE TABLE IF NOT EXISTS rooms (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  theme TEXT NOT NULL,
  creator_email TEXT,
  admin_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'archived'
  created_at INTEGER NOT NULL,
  expire_at INTEGER NOT NULL,
  zine_json TEXT
);

CREATE TABLE IF NOT EXISTS email_quota (
  day TEXT PRIMARY KEY, -- UTC YYYY-MM-DD
  sent_count INTEGER NOT NULL DEFAULT 0
);