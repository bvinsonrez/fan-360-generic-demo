// Minimal in-memory D1 stand-in: recognises only the statements the Worker issues.
export function createFakeD1() {
  const counters = new Map(); // key -> { count, window_start }
  const chatLog = [];
  const stmt = (sql) => {
    let args = [];
    const s = {
      bind(...a) { args = a; return s; },
      async first() {
        if (/^SELECT .* FROM rate_counters/i.test(sql)) return counters.has(args[0]) ? { ...counters.get(args[0]) } : null;
        throw new Error(`fake-d1: unsupported first(): ${sql}`);
      },
      async all() {
        if (/^SELECT .* FROM chat_log/i.test(sql)) return { results: chatLog.slice(-(args[0] || 50)).reverse() };
        throw new Error(`fake-d1: unsupported all(): ${sql}`);
      },
      async run() {
        if (/^INSERT OR REPLACE INTO rate_counters/i.test(sql)) { counters.set(args[0], { count: args[1], window_start: args[2] }); return { success: true }; }
        if (/^INSERT INTO chat_log/i.test(sql)) {
          const [ts, tab, question, answer, model, latency_ms, error, ip_hash] = args;
          chatLog.push({ ts, tab, question, answer, model, latency_ms, error, ip_hash });
          return { success: true };
        }
        if (/^DELETE FROM chat_log WHERE ts < \?/i.test(sql)) {
          let n = 0;
          for (let i = chatLog.length - 1; i >= 0; i--) if (chatLog[i].ts < args[0]) { chatLog.splice(i, 1); n++; }
          return { success: true, meta: { changes: n } };
        }
        throw new Error(`fake-d1: unsupported run(): ${sql}`);
      },
    };
    return s;
  };
  return { prepare: stmt, _counters: counters, _chatLog: chatLog };
}
