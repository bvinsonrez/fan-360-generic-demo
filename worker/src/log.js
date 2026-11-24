
const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

// Logging must never break a response.
export async function logTurn(db, row) {
  try {
    await db.prepare('INSERT INTO chat_log (ts, tab, question, answer, model, latency_ms, error, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(row.ts, row.tab, row.question, String(row.answer || '').slice(0, 1500), row.model, row.latency_ms, row.error ? 1 : 0, row.ip_hash)
      .run();
  } catch { /* swallow */ }
}

export async function pruneLog(db, now) {
  try {
    await db.prepare('DELETE FROM chat_log WHERE ts < ?').bind(new Date(now - RETENTION_MS).toISOString()).run();
  } catch { /* swallow */ }
}

