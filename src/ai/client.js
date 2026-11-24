// Browser client for the AI proxy. Every failure surfaces as AiUnavailable so the panel has one message to show.
class AiUnavailable extends Error {
  constructor(message) { super(message || 'AI assistant unavailable'); this.name = 'AiUnavailable'; }
}

const base = (url) => String(url).replace(/\/+$/, '');
const post = (fetchImpl, url, path, payload, signal) => (fetchImpl || ((...a) => globalThis.fetch(...a)))(
  `${base(url)}${path}`,
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal },
);

// Yields text deltas. Throws AiUnavailable on non-2xx, network error, or a stream that ends without [DONE].
// If the caller aborts, it ends quietly (an abort is not a failure).
async function* streamChat({ url, tab, digest, history, question, signal, fetchImpl }) {
  let res;
  try {
    res = await post(fetchImpl, url, '/chat', { tab, digest, history, question }, signal);
  } catch (e) {
    if (signal && signal.aborted) return;
    throw new AiUnavailable(e && e.message);
  }
  if (!res.ok || !res.body) throw new AiUnavailable(`proxy returned ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let done = false;
  try {
    while (!done) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (e) {
        if (signal && signal.aborted) return;
        throw new AiUnavailable(e && e.message);
      }
      if (signal && signal.aborted) return;
      if (chunk.done) break;
      buf += dec.decode(chunk.value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') { done = true; break; }
        let obj;
        try { obj = JSON.parse(payload); } catch { continue; }
        if (obj && typeof obj.t === 'string') yield obj.t;
      }
    }
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
  if (!done) throw new AiUnavailable('stream ended early');
}

async function analyze({ url, digest, signal, fetchImpl }) {
  let res;
  try {
    res = await post(fetchImpl, url, '/analyze', { tab: 'segments', digest }, signal);
  } catch (e) {
    throw new AiUnavailable(e && e.message);
  }
  if (!res.ok) throw new AiUnavailable(`proxy returned ${res.status}`);
  let json;
  try { json = await res.json(); } catch { throw new AiUnavailable('bad reply'); }
  if (!json || typeof json.summary !== 'string' || typeof json.action !== 'string') throw new AiUnavailable('bad reply');
  return { summary: json.summary, action: json.action };
}

module.exports = { streamChat, analyze, AiUnavailable };
