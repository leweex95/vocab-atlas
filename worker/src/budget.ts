export async function reserveProviderRequest(db: D1Database, userId: string, languageId: string, localDate: string, limit: number): Promise<boolean> {
  const reserved = await db.prepare(`
    INSERT INTO request_budgets (user_id, language_id, local_date, request_count)
    VALUES (?, ?, ?, 1)
    ON CONFLICT(user_id, language_id, local_date) DO UPDATE SET request_count = request_count + 1
    WHERE request_count < ?
    RETURNING request_count
  `).bind(userId, languageId, localDate, limit).first<{ request_count: number }>();
  return reserved !== null;
}
