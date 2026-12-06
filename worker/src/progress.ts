export type EvidenceKind = "spontaneous_active" | "cued_active" | "receptive" | "exposure";
export type EvidenceOutcome = "correct" | "incorrect" | "uncertain" | "viewed";
export type ProgressStatus = "unassessed" | "exposed" | "partial" | "mastered" | "needs_practice";

export interface EvidenceEvent {
  id: string;
  entry_id: string;
  sense_id: string | null;
  session_id: string | null;
  kind: EvidenceKind;
  outcome: EvidenceOutcome;
  independent: boolean;
  created_at: string;
  modality?: "speech" | "text";
}

export interface ReducedProgress {
  status: ProgressStatus;
  exposure_count: number;
  correct_active_count: number;
  correct_passive_count: number;
  incorrect_count: number;
  last_seen_at: string | null;
  last_tested_at: string | null;
}

export function reduceEvidence(events: EvidenceEvent[]): ReducedProgress {
  const ordered = [...events].sort((left, right) => left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id));
  const assessments = ordered.filter((event) => event.kind !== "exposure" && (event.outcome === "correct" || event.outcome === "incorrect"));
  const latestAssessment = assessments.at(-1);
  const lastFailure = [...assessments].reverse().find((event) => event.outcome === "incorrect");
  const active = ordered.filter((event) => event.kind === "spontaneous_active" && event.outcome === "correct" && event.independent && (event.modality ?? "speech") === "speech" && (!lastFailure || event.created_at > lastFailure.created_at));
  const activeSessions = new Set(active.flatMap((event) => event.session_id ? [event.session_id] : []));
  const activeDays = new Set(active.map((event) => event.created_at.slice(0, 10)));
  const exposureCount = ordered.filter((event) => event.kind === "exposure" && event.outcome === "viewed").length;
  const correctActiveCount = ordered.filter((event) => event.kind === "spontaneous_active" && event.outcome === "correct" && event.independent).length;
  const correctPassiveCount = ordered.filter((event) => (event.kind === "receptive" || event.kind === "cued_active") && event.outcome === "correct").length;
  const incorrectCount = ordered.filter((event) => event.outcome === "incorrect").length;
  const status: ProgressStatus = latestAssessment?.outcome === "incorrect"
    ? "needs_practice"
    : activeSessions.size >= 2 && activeDays.size >= 2
      ? "mastered"
      : correctActiveCount + correctPassiveCount > 0
        ? "partial"
        : exposureCount > 0
          ? "exposed"
          : "unassessed";
  return {
    status,
    exposure_count: exposureCount,
    correct_active_count: correctActiveCount,
    correct_passive_count: correctPassiveCount,
    incorrect_count: incorrectCount,
    last_seen_at: ordered.at(-1)?.created_at ?? null,
    last_tested_at: assessments.at(-1)?.created_at ?? null,
  };
}

export async function recordEvidence(db: D1Database, userId: string, languageId: string, event: EvidenceEvent, dailyDate?: string): Promise<void> {
  const statements = [insertEvent(db, userId, languageId, event), refreshProgress(db, userId, languageId, event.entry_id)];
  if (dailyDate) {
    statements.unshift(db.prepare("UPDATE daily_cards SET viewed_at = COALESCE(viewed_at, ?) WHERE user_id = ? AND language_id = ? AND local_date = ? AND entry_id = ?")
      .bind(event.created_at, userId, languageId, dailyDate, event.entry_id));
  }
  await db.batch(statements);
}

export async function persistSessionAssessment(
  db: D1Database,
  userId: string,
  languageId: string,
  sessionId: string,
  submissionKey: string,
  assessmentJson: string,
  completedAt: string,
  events: EvidenceEvent[],
  topicSignals?: { clusterId: string; notDemonstratedEntryIds: string[] },
): Promise<void> {
  const statements = [db.prepare(`UPDATE sessions SET submission_key = ?, assessment_json = ?, completed_at = ?
    WHERE id = ? AND user_id = ? AND language_id = ? AND completed_at IS NULL`)
    .bind(submissionKey, assessmentJson, completedAt, sessionId, userId, languageId)];
  for (const event of events) statements.push(insertConditionalEvent(db, userId, languageId, sessionId, submissionKey, assessmentJson, event));
  for (const entryId of new Set(events.map((event) => event.entry_id))) statements.push(refreshProgress(db, userId, languageId, entryId));
  for (const entryId of topicSignals?.notDemonstratedEntryIds ?? []) {
    statements.push(db.prepare(`INSERT INTO probe_signals (user_id, language_id, session_id, entry_id, cluster_id, created_at)
      SELECT ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM sessions WHERE id = ? AND user_id = ? AND language_id = ? AND cluster_id = ? AND submission_key = ? AND assessment_json = ?)
      ON CONFLICT(session_id, entry_id) DO NOTHING`)
      .bind(userId, languageId, sessionId, entryId, topicSignals!.clusterId, completedAt,
        sessionId, userId, languageId, topicSignals!.clusterId, submissionKey, assessmentJson));
  }
  await db.batch(statements);
}

function insertEvent(db: D1Database, userId: string, languageId: string, event: EvidenceEvent): D1PreparedStatement {
  return db.prepare(`INSERT INTO evidence (id, user_id, language_id, entry_id, sense_id, session_id, kind, outcome, independent, created_at, excerpt, modality)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?) ON CONFLICT(id) DO NOTHING`)
    .bind(event.id, userId, languageId, event.entry_id, event.sense_id, event.session_id, event.kind, event.outcome, Number(event.independent), event.created_at, event.modality ?? null);
}

function insertConditionalEvent(db: D1Database, userId: string, languageId: string, sessionId: string, submissionKey: string, assessmentJson: string, event: EvidenceEvent): D1PreparedStatement {
  return db.prepare(`INSERT INTO evidence (id, user_id, language_id, entry_id, sense_id, session_id, kind, outcome, independent, created_at, excerpt, modality)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?
    WHERE EXISTS (SELECT 1 FROM sessions WHERE id = ? AND user_id = ? AND language_id = ? AND submission_key = ? AND assessment_json = ?)
    ON CONFLICT(id) DO NOTHING`)
    .bind(event.id, userId, languageId, event.entry_id, event.sense_id, event.session_id, event.kind, event.outcome, Number(event.independent), event.created_at, event.modality ?? null,
      sessionId, userId, languageId, submissionKey, assessmentJson);
}

function refreshProgress(db: D1Database, userId: string, languageId: string, entryId: string): D1PreparedStatement {
  return db.prepare(`
    WITH scoped AS (
      SELECT * FROM evidence WHERE user_id = ? AND language_id = ? AND entry_id = ?
    ), failures AS (
      SELECT MAX(CASE WHEN outcome = 'incorrect' AND kind != 'exposure' THEN created_at END) AS failed_at FROM scoped
    ), stats AS (
      SELECT
        SUM(CASE WHEN kind = 'exposure' AND outcome = 'viewed' THEN 1 ELSE 0 END) AS exposure_count,
        SUM(CASE WHEN kind = 'spontaneous_active' AND outcome = 'correct' AND independent = 1 THEN 1 ELSE 0 END) AS correct_active_count,
        SUM(CASE WHEN kind IN ('receptive', 'cued_active') AND outcome = 'correct' THEN 1 ELSE 0 END) AS correct_passive_count,
        SUM(CASE WHEN outcome = 'incorrect' THEN 1 ELSE 0 END) AS incorrect_count,
        MAX(created_at) AS last_seen_at,
        MAX(CASE WHEN kind != 'exposure' THEN created_at END) AS last_tested_at,
        SUM(CASE WHEN (kind = 'exposure' AND outcome = 'viewed' OR outcome = 'correct') AND (failures.failed_at IS NULL OR created_at > failures.failed_at) THEN 1 ELSE 0 END) AS successful_reviews,
        COUNT(DISTINCT CASE WHEN kind = 'spontaneous_active' AND outcome = 'correct' AND independent = 1 AND (modality IS NULL OR modality = 'speech') AND session_id IS NOT NULL AND (failures.failed_at IS NULL OR created_at > failures.failed_at) THEN session_id END) AS mastery_sessions,
        COUNT(DISTINCT CASE WHEN kind = 'spontaneous_active' AND outcome = 'correct' AND independent = 1 AND (modality IS NULL OR modality = 'speech') AND session_id IS NOT NULL AND (failures.failed_at IS NULL OR created_at > failures.failed_at) THEN substr(created_at, 1, 10) END) AS mastery_days
      FROM scoped CROSS JOIN failures
    ), latest AS (
      SELECT outcome FROM scoped WHERE kind != 'exposure' AND outcome IN ('correct', 'incorrect') ORDER BY created_at DESC, id DESC LIMIT 1
    )
    INSERT INTO progress (user_id, language_id, entry_id, status, exposure_count, correct_active_count, correct_passive_count, incorrect_count, last_seen_at, last_tested_at, next_review_at)
    SELECT ?, ?, ?,
      CASE WHEN (SELECT outcome FROM latest) = 'incorrect' THEN 'needs_practice'
           WHEN mastery_sessions >= 2 AND mastery_days >= 2 THEN 'mastered'
           WHEN correct_active_count + correct_passive_count > 0 THEN 'partial'
           WHEN exposure_count > 0 THEN 'exposed' ELSE 'unassessed' END,
       exposure_count, correct_active_count, correct_passive_count, incorrect_count, last_seen_at, last_tested_at,
       CASE WHEN (SELECT outcome FROM latest) = 'incorrect' THEN datetime((SELECT MAX(created_at) FROM scoped WHERE outcome = 'incorrect'), '+1 day')
         WHEN successful_reviews > 0 THEN datetime(last_seen_at, '+' || CASE WHEN successful_reviews = 1 THEN 1 WHEN successful_reviews = 2 THEN 3 WHEN successful_reviews = 3 THEN 7 ELSE 14 END || ' days')
         ELSE NULL END
    FROM stats
    ON CONFLICT(user_id, language_id, entry_id) DO UPDATE SET
      status = excluded.status, exposure_count = excluded.exposure_count,
      correct_active_count = excluded.correct_active_count, correct_passive_count = excluded.correct_passive_count,
      incorrect_count = excluded.incorrect_count, last_seen_at = excluded.last_seen_at,
      last_tested_at = excluded.last_tested_at, next_review_at = excluded.next_review_at
  `).bind(userId, languageId, entryId, userId, languageId, entryId);
}
