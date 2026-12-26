ALTER TABLE play_sessions ADD COLUMN device_name TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_play_sessions_user_device
  ON play_sessions(user_id, device_name);
