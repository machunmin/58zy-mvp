CREATE TABLE IF NOT EXISTS rooms (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  theme TEXT NOT NULL,
  creator_email TEXT,
  admin_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  expire_at INTEGER NOT NULL,
  zine_json TEXT
);

CREATE TABLE IF NOT EXISTS email_quota (
  day TEXT PRIMARY KEY,
  sent_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rate_limits (
  ip TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS capsules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_slug TEXT NOT NULL,
  room_title TEXT NOT NULL,
  author TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  send_at INTEGER NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS story_chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'web',
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS firework_subs (
  email TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
