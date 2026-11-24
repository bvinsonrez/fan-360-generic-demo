import { LIMITS } from './limits.js';

// Fixed-window counters in D1. Read-then-write is not atomic; that is fine for a demo limiter,
// and the daily ceiling plus the provider spend cap bound the worst case.
export function createLimiter(db, now = Date.now) {
  async function hit(key, windowMs, max) {
    const t = now();
    const row = await db.prepare('SELECT count, window_start FROM rate_counters WHERE key = ?').bind(key).first();
    let count = 1;
    let start = t;
    if (row && t - row.window_start < windowMs) { count = row.count + 1; start = row.window_start; }
    if (count > max) return false;
    await db.prepare('INSERT OR REPLACE INTO rate_counters (key, count, window_start) VALUES (?, ?, ?)').bind(key, count, start).run();
    return true;
  }
  return {
    checkIp: (ipHash, route) => hit(`ip:${route}:${ipHash}`, LIMITS.windowMs, route === 'analyze' ? LIMITS.analyzePerWindow : LIMITS.chatPerWindow),
    checkDaily: () => {
      const day = new Date(now()).toISOString().slice(0, 10);
      return hit(`daily:${day}`, 24 * 60 * 60 * 1000, LIMITS.dailyCeiling);
    },
  };
}
