import { LIMITS, TABS } from './limits.js';
import { validateChat, validateAnalyze, originAllowed } from './validate.js';
import { createLimiter } from './ratelimit.js';
import { SYSTEM_PROMPT, ANALYZE_SUFFIX } from './prompt.js';
import { logTurn, pruneLog } from './log.js';

const DEFAULT_UPSTREAM = 'https://api.anthropic.com/v1/messages';
const DEFAULT_MODEL = 'claude-haiku-5-5';
const MAX_BODY_CHARS = 16384;
const UPSTREAM_TIMEOUT_MS = 25000;
const enc = new TextEncoder();
const dec = new TextDecoder();

const corsHeaders = (origin) => ({ 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'Origin' });
const json = (status, obj, origin) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...(origin ? corsHeaders(origin) : {}) } });

async function hashIp(salt, ip) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', enc.encode(`${salt}${ip}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function upstreamRequest(env, messages, stream) {
  const body = {
    model: env.MODEL || DEFAULT_MODEL,
    max_tokens: LIMITS.maxTokens,
    system: SYSTEM_PROMPT,
    messages,
    thinking: { type: 'disabled' },
    output_config: { effort: 'low' },
    ...(stream ? { stream: true } : {}),
  };
  return {
    url: env.UPSTREAM_URL || DEFAULT_UPSTREAM,
    init: {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    },
  };
}

const userMessage = (tab, digest, tail) => `Current tab: ${tab}\nDashboard digest (JSON):\n${JSON.stringify(digest)}\n\n${tail}`;

// Anthropic SSE -> {kind:'text', t} | {kind:'done'} | {kind:'error'} | {kind:'end'} (stream closed with no message_stop).
// Only content_block_delta/text_delta is forwarded; pings, thinking and every other event are ignored.
async function* upstreamEvents(res) {
  const reader = res.body.getReader();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        let evt;
        try { evt = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (evt.type === 'content_block_delta' && evt.delta && evt.delta.type === 'text_delta' && typeof evt.delta.text === 'string') yield { kind: 'text', t: evt.delta.text };
        else if (evt.type === 'message_stop') { yield { kind: 'done' }; return; }
        else if (evt.type === 'error') { yield { kind: 'error' }; return; }
      }
    }
    yield { kind: 'end' };
  } catch {
    yield { kind: 'error' };
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
}

function extractText(json) {
  const block = Array.isArray(json && json.content) ? json.content.find((c) => c && c.type === 'text') : undefined;
  return block && typeof block.text === 'string' ? block.text : null;
}

export async function respond(request, env, deps = {}) {
  const doFetch = deps.fetch || ((...a) => globalThis.fetch(...a));
  const now = deps.now || Date.now;
  const random = deps.random || Math.random;
  const origin = request.headers.get('Origin');
  const url = new URL(request.url);

  if (!originAllowed(origin)) return json(403, { error: 'origin' });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (url.pathname !== '/chat' && url.pathname !== '/analyze') return json(404, { error: 'not found' }, origin);
  if (request.method !== 'POST') return json(405, { error: 'method' }, origin);
  const route = url.pathname === '/chat' ? 'chat' : 'analyze';

  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) return json(413, { error: 'too large' }, origin);
  let parsed;
  try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
  const v = route === 'chat' ? validateChat(parsed) : validateAnalyze(parsed);
  if (!v.ok) return json(v.status, { error: v.error }, origin);

  const ipHash = await hashIp(env.IP_SALT || '', request.headers.get('CF-Connecting-IP') || '');
  const limiter = createLimiter(env.DB, now);
  if (!(await limiter.checkIp(ipHash, route))) return json(429, { error: 'rate' }, origin);
  if (!(await limiter.checkDaily())) return json(503, { error: 'ceiling' }, origin);
  if (random() < 1 / 50) await pruneLog(env.DB, now());

  const startedAt = now();
  const model = env.MODEL || DEFAULT_MODEL;
  const { tab } = v.value;
  const question = route === 'chat' ? v.value.question : '(segment analysis)';
  const log = (answer, error) => logTurn(env.DB, { ts: new Date(now()).toISOString(), tab, question, answer, model, latency_ms: now() - startedAt, error, ip_hash: ipHash });
  const upstreamFail = async () => { await log('', 1); return json(502, { error: 'upstream' }, origin); };

  const messages = route === 'chat'
    ? [...v.value.history, { role: 'user', content: userMessage(tab, v.value.digest, `Question: ${v.value.question}`) }]
    : [{ role: 'user', content: userMessage(tab, v.value.digest, ANALYZE_SUFFIX) }];
  const { url: upstreamUrl, init } = upstreamRequest(env, messages, route === 'chat');

  let res;
  try { res = await doFetch(upstreamUrl, init); } catch { return upstreamFail(); }
  if (!res.ok) return upstreamFail();

  if (route === 'analyze') {
    let out = null;
    try {
      const text = extractText(await res.json());
      const m = text && text.match(/\{[\s\S]*\}/);
      const j = m && JSON.parse(m[0]);
      if (j && typeof j.summary === 'string' && typeof j.action === 'string') out = { summary: j.summary, action: j.action };
    } catch { /* falls through */ }
    if (!out) return upstreamFail();
    await log(JSON.stringify(out), 0);
    return json(200, out, origin);
  }

  // Chat: peek at the first event so a failure before any text can still be a clean 502.
  const events = upstreamEvents(res);
  const first = (await events.next()).value;
  if (!first || first.kind === 'error' || first.kind === 'end') { return upstreamFail(); }

  let answer = '';
  let pending = first;
  const sse = (obj) => enc.encode(`data: ${typeof obj === 'string' ? obj : JSON.stringify(obj)}\n\n`);
  const stream = new ReadableStream({
    async pull(controller) {
      const ev = pending || (await events.next()).value || { kind: 'end' };
      pending = null;
      if (ev.kind === 'text') { answer += ev.t; controller.enqueue(sse({ t: ev.t })); return; }
      if (ev.kind === 'done') { controller.enqueue(sse('[DONE]')); await log(answer, 0); } else { await log(answer, 1); }
      controller.close();
    },
    async cancel() { await log(answer, 0); await events.return(); },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', ...corsHeaders(origin) } });
}

export default { fetch: (request, env) => respond(request, env) };
