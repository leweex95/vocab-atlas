ALTER TABLE sessions ADD COLUMN cluster_id TEXT;
ALTER TABLE sessions ADD COLUMN probe_depth INTEGER NOT NULL DEFAULT 1;

CREATE TABLE probe_signals (
  user_id TEXT NOT NULL,
  language_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  cluster_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (session_id, entry_id)
);
CREATE INDEX probe_signals_user_language_cluster ON probe_signals(user_id, language_id, cluster_id);
CREATE INDEX probe_signals_user_language_entry ON probe_signals(user_id, language_id, entry_id);
