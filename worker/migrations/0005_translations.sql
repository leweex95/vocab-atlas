CREATE TABLE translations (
  user_id TEXT NOT NULL,
  language_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  target_language TEXT NOT NULL,
  pack_version TEXT NOT NULL,
  translations_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, language_id, entry_id, target_language, pack_version)
);