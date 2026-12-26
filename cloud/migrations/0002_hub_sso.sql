CREATE TABLE IF NOT EXISTS hub_links (
  user_id INTEGER PRIMARY KEY,
  hub_uid INTEGER NOT NULL UNIQUE,
  hub_username TEXT NOT NULL DEFAULT '',
  hub_nickname TEXT NOT NULL DEFAULT '',
  hub_avatar TEXT NOT NULL DEFAULT '',
  share_playtime INTEGER NOT NULL DEFAULT 0,
  share_status INTEGER NOT NULL DEFAULT 0,
  linked_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hub_oauth_states (
  state TEXT PRIMARY KEY,
  poll_hash TEXT NOT NULL UNIQUE,
  mode TEXT NOT NULL,
  user_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  hub_uid INTEGER,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hub_oauth_states_expires ON hub_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS hub_presence (
  user_id INTEGER PRIMARY KEY,
  profile_id TEXT NOT NULL,
  game_name TEXT NOT NULL,
  started_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
