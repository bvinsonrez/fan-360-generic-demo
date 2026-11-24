import { LIMITS, ALLOWED_ORIGINS, TABS } from './limits.js';

const bad = (error, status = 400) => ({ ok: false, status, error });
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const bytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length;

export function originAllowed(origin) {
  return typeof origin === 'string' && ALLOWED_ORIGINS.includes(origin);
}

function checkDigest(digest) {
  if (!isPlainObject(digest)) return bad('digest must be an object');
  if (bytes(digest) > LIMITS.digestBytes) return bad('digest too large', 413);
  return null;
}

// History must alternate user/assistant starting with user and end on assistant (the new question is the next user turn).
function checkHistory(history) {
  if (history === undefined) return { ok: true, value: [] };
  if (!Array.isArray(history)) return bad('history must be an array');
  const turns = [];
  for (let i = 0; i < history.length; i++) {
    const t = history[i];
    if (!isPlainObject(t) || (t.role !== 'user' && t.role !== 'assistant')) return bad('history roles must be user or assistant');
    if (typeof t.content !== 'string' || t.content.length > LIMITS.turnChars) return bad('history turn invalid or too long');
    if (t.role !== (i % 2 === 0 ? 'user' : 'assistant')) return bad('history must alternate user and assistant, starting with user');
    turns.push({ role: t.role, content: t.content });
  }
  if (turns.length % 2 === 1) return bad('history must end with an assistant turn');
  return { ok: true, value: turns.slice(-LIMITS.historyTurns) };
}

export function validateChat(body) {
  if (!isPlainObject(body) || Object.keys(body).length === 0) return bad('body must be a JSON object');
  if (!TABS.includes(body.tab)) return bad('unknown tab');
  if (typeof body.question !== 'string' || !body.question.trim() || body.question.length > LIMITS.question) return bad('question missing or too long');
  const d = checkDigest(body.digest);
  if (d) return d;
  const h = checkHistory(body.history);
  if (!h.ok) return h;
  return { ok: true, value: { tab: body.tab, digest: body.digest, history: h.value, question: body.question } };
}

export function validateAnalyze(body) {
  if (!isPlainObject(body) || Object.keys(body).length === 0) return bad('body must be a JSON object');
  if (body.tab !== 'segments') return bad('analyze is only available for segments');
  const d = checkDigest(body.digest);
  if (d) return d;
  return { ok: true, value: { tab: 'segments', digest: body.digest } };
}
