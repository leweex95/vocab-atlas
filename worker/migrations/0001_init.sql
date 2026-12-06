CREATE TABLE settings (
  user_id TEXT NOT NULL,
  language_id TEXT NOT NULL,
  sampling_mode TEXT NOT NULL DEFAULT 'random',
  timezone TEXT NOT NULL DEFAULT 'Europe/Budapest',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, language_id)
);

CREATE TABLE evidence (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  language_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  sense_id TEXT,
  session_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('spontaneous_active', 'cued_active', 'receptive', 'exposure')),
  outcome TEXT NOT NULL CHECK (outcome IN ('correct', 'incorrect', 'uncertain', 'viewed')),
  independent INTEGER NOT NULL CHECK (independent IN (0, 1)),
  created_at TEXT NOT NULL,
  excerpt TEXT
);
CREATE INDEX evidence_user_language_entry ON evidence(user_id, language_id, entry_id);
CREATE INDEX evidence_session ON evidence(user_id, session_id);

CREATE TABLE progress (
  user_id TEXT NOT NULL,
  language_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('unassessed', 'exposed', 'partial', 'mastered', 'needs_practice')),
  exposure_count INTEGER NOT NULL DEFAULT 0,
  correct_active_count INTEGER NOT NULL DEFAULT 0,
  correct_passive_count INTEGER NOT NULL DEFAULT 0,
  incorrect_count INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT,
  last_tested_at TEXT,
  next_review_at TEXT,
  PRIMARY KEY (user_id, language_id, entry_id)
);

CREATE TABLE daily_cards (
  user_id TEXT NOT NULL,
  language_id TEXT NOT NULL,
  local_date TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  card_json TEXT NOT NULL,
  viewed_at TEXT,
  PRIMARY KEY (user_id, language_id, local_date)
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  language_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  target_ids_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
