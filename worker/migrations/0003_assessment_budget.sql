ALTER TABLE sessions ADD COLUMN submission_key TEXT;
ALTER TABLE sessions ADD COLUMN assessment_json TEXT;
CREATE UNIQUE INDEX sessions_idempotency ON sessions(user_id, language_id, submission_key) WHERE submission_key IS NOT NULL;

CREATE TABLE request_budgets (
  user_id TEXT NOT NULL,
  language_id TEXT NOT NULL,
  local_date TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, language_id, local_date)
);
