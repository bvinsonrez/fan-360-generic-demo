const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeNode, find, install } = require('./dom-stub');
install();
const { streamChat, analyze, AiUnavailable } = require('../src/ai/client');
const { createPanel } = require('../src/ui/ai-panel');

const UNAVAILABLE = 'AI assistant unavailable right now';
const insights = [
  { tab: 'fnb', summary: 'FNB SUMMARY', trend: 'FNB TREND', action: 'FNB ACTION', sources: ['a', 'b'] },
  { tab: 'groups', summary: 'GROUPS SUMMARY', trend: 'GROUPS TREND', action: 'GROUPS ACTION', sources: ['a', 'b'] },
];
const suggested = { fnb: ['Q one?', 'Q two?', 'Q three?'], groups: ['G one?', 'G two?', 'G three?'], ticketing: ['T one?', 'T two?', 'T three?'] };
const digest = (tab) => ({ tab, title: tab, facts: [], charts: [], derived: [] });
const enc = new TextEncoder();
const line = (o) => `data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`;

// A controllable SSE response for tests that need to interleave.
function controlled() {
  let ctl;
  const body = new ReadableStream({ start(c) { ctl = c; } });
  return { response: new Response(body, { status: 200 }), push: (s) => ctl.enqueue(enc.encode(s)), end: () => ctl.close() };
}
const okStream = (chunks, { done = true } = {}) => new Response(new ReadableStream({
  start(c) { for (const ch of chunks) c.enqueue(enc.encode(line({ t: ch }))); if (done) c.enqueue(enc.encode(line('[DONE]'))); c.close(); },
}), { status: 200 });

function setup(fetchImpl) {
  const root = makeNode('aside');
  const reqs = [];
  const wrapped = fetchImpl && (async (url, init) => { reqs.push({ url, init, body: JSON.parse(init.body) }); return fetchImpl(url, init, reqs.length); });
  const panel = createPanel(root, { proxyUrl: 'https://w.example/', insights, suggested, fetchImpl: wrapped });
  const q = (cls) => find(root, cls);
  const send = async (text) => {
    const input = q('ai-input')[0];
    input.value = text;
    await q('ai-form')[0].listeners.submit({ preventDefault() {} });
  };
  return { root, panel, reqs, q, send };
}

// ---- client ----
test('streamChat yields text deltas across chunk boundaries and posts to /chat', async () => {
  const text = line({ t: 'Hel' }) + line({ t: 'lo' }) + line('[DONE]');
  const bytes = enc.encode(text);
  let calls = 0;
  const fetchImpl = async (url, init) => {
    calls++;
    assert.equal(url, 'https://w.example/chat');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body), { tab: 'fnb', digest: digest('fnb'), history: [], question: 'Hi?' });
    return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 5) c.enqueue(bytes.slice(i, i + 5)); c.close(); } }), { status: 200 });
  };
  const out = [];
  for await (const t of streamChat({ url: 'https://w.example/', tab: 'fnb', digest: digest('fnb'), history: [], question: 'Hi?', fetchImpl })) out.push(t);
  assert.deepEqual(out, ['Hel', 'lo']);
  assert.equal(calls, 1);
});

test('streamChat throws AiUnavailable on non-2xx, network error, and stream without [DONE]', async () => {
  const run = (fetchImpl) => (async () => { for await (const _ of streamChat({ url: 'https://w', tab: 'fnb', digest: {}, history: [], question: 'q', fetchImpl })); })();
  await assert.rejects(run(async () => new Response('{"error":"ceiling"}', { status: 503 })), AiUnavailable);
  await assert.rejects(run(async () => { throw new TypeError('network'); }), AiUnavailable);
  await assert.rejects(run(async () => okStream(['partial'], { done: false })), AiUnavailable);
});

test('analyze posts the digest and returns summary and action', async () => {
  const fetchImpl = async (url, init) => {
    assert.equal(url, 'https://w.example/analyze');
    assert.deepEqual(JSON.parse(init.body), { tab: 'segments', digest: digest('segments') });
    return new Response(JSON.stringify({ summary: 'S', action: 'A' }), { status: 200 });
  };
  assert.deepEqual(await analyze({ url: 'https://w.example/', digest: digest('segments'), fetchImpl }), { summary: 'S', action: 'A' });
  await assert.rejects(analyze({ url: 'https://w', digest: {}, fetchImpl: async () => new Response('x', { status: 502 }) }), AiUnavailable);
});

// ---- panel ----
test('insight card shows summary, trend, action and the synthetic-data label', () => {
  const { panel, root, q } = setup(async () => okStream([]));
  panel.update('fnb', digest('fnb'));
  const card = q('ai-card')[0];
  assert.ok(card);
  for (const s of ['FNB SUMMARY', 'FNB TREND', 'FNB ACTION', 'AI-generated from synthetic data']) assert.ok(card.textContent.includes(s), s);
  panel.update('groups', digest('groups'));
  assert.ok(q('ai-card')[0].textContent.includes('GROUPS SUMMARY'));
  assert.ok(!root.textContent.includes('FNB SUMMARY'));
});

test('a tab with no insight shows no card and no error', () => {
  const { panel, root, q } = setup(async () => okStream([]));
  panel.update('ticketing', digest('ticketing'));
  assert.equal(q('ai-card').length, 0);
  assert.ok(!root.textContent.includes(UNAVAILABLE));
  assert.equal(q('ai-suggest').length, 3);
});

test('suggested questions swap per tab', () => {
  const { panel, q } = setup(async () => okStream([]));
  panel.update('fnb', digest('fnb'));
  assert.deepEqual(q('ai-suggest').map((b) => b.textContent), suggested.fnb);
  panel.update('groups', digest('groups'));
  assert.deepEqual(q('ai-suggest').map((b) => b.textContent), suggested.groups);
});

test('clicking a suggested question sends it, then shows user bubble and streamed assistant bubble', async () => {
  const { panel, q, reqs } = setup(async () => okStream(['Hello', ' there']));
  panel.update('fnb', digest('fnb'));
  await q('ai-suggest')[1].listeners.click();
  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].body.question, 'Q two?');
  assert.equal(reqs[0].body.tab, 'fnb');
  assert.deepEqual(reqs[0].body.history, []);
  const bubbles = [...q('ai-msg')];
  assert.equal(bubbles.length, 2);
  assert.ok(bubbles[0].className.includes('ai-user') && bubbles[0].textContent === 'Q two?');
  assert.ok(bubbles[1].className.includes('ai-assistant') && bubbles[1].textContent === 'Hello there');
});

test('typed question over 500 chars is blocked client-side with a message', async () => {
  const { panel, send, reqs, root } = setup(async () => okStream(['x']));
  panel.update('fnb', digest('fnb'));
  await send('a'.repeat(501));
  assert.equal(reqs.length, 0);
  assert.ok(root.textContent.includes('500 characters'));
  await send('   ');
  assert.equal(reqs.length, 0);
});

test('fetch rejecting, 503 ceiling, and a stream without [DONE] each show the unavailable text and keep the card', async () => {
  const modes = [
    async () => { throw new TypeError('network'); },
    async () => new Response('{"error":"ceiling"}', { status: 503 }),
    async () => okStream(['partial'], { done: false }),
  ];
  for (const f of modes) {
    const { panel, send, root, q } = setup(f);
    panel.update('fnb', digest('fnb'));
    await send('Why?');
    assert.ok(root.textContent.includes(UNAVAILABLE));
    assert.ok(q('ai-card')[0].textContent.includes('FNB SUMMARY'));
  }
});

test('an unavailable turn is not sent back as history', async () => {
  let n = 0;
  const { panel, send, reqs } = setup(async () => (++n === 1 ? new Response('x', { status: 502 }) : okStream(['ok'])));
  panel.update('fnb', digest('fnb'));
  await send('first');
  await send('second');
  assert.deepEqual(reqs[1].body.history, []);
});

test('switching tabs mid-stream aborts the request and the late answer never reaches the new thread', async () => {
  const c = controlled();
  const { panel, send, reqs, q, root } = setup(async () => c.response);
  panel.update('fnb', digest('fnb'));
  const pending = send('Slow question?');
  await new Promise((r) => setTimeout(r, 5));
  c.push(line({ t: 'early ' }));
  await new Promise((r) => setTimeout(r, 5));
  panel.update('groups', digest('groups'));
  assert.equal(reqs[0].init.signal.aborted, true);
  c.push(line({ t: 'LATE CHUNK' }) + line('[DONE]'));
  c.end();
  await pending;
  assert.equal(q('ai-msg').length, 0, 'new tab thread is empty');
  assert.ok(!root.textContent.includes('LATE CHUNK'));
  assert.ok(!root.textContent.includes(UNAVAILABLE), 'abort is not an error');
});

test('history sent is at most 6 turns, starts with user, per-tab thread', async () => {
  const { panel, send, reqs } = setup(async () => okStream(['ans']));
  panel.update('fnb', digest('fnb'));
  for (let i = 1; i <= 5; i++) await send(`q${i}`);
  assert.deepEqual(reqs[0].body.history, []);
  assert.equal(reqs[1].body.history.length, 2);
  assert.equal(reqs[3].body.history.length, 6);
  assert.equal(reqs[4].body.history.length, 6);
  for (const r of reqs) {
    if (r.body.history.length) assert.equal(r.body.history[0].role, 'user');
    r.body.history.forEach((t, i) => assert.equal(t.role, i % 2 === 0 ? 'user' : 'assistant'));
  }
  assert.deepEqual(reqs[4].body.history.slice(-2), [{ role: 'user', content: 'q4' }, { role: 'assistant', content: 'ans' }]);
  panel.update('groups', digest('groups'));
  await send('fresh');
  assert.deepEqual(reqs[5].body.history, []);
});

test('footer carries the logging notice and the synthetic-data label', () => {
  const { panel, q } = setup(async () => okStream([]));
  panel.update('fnb', digest('fnb'));
  const f = q('ai-footer')[0].textContent;
  assert.ok(f.includes('Questions are logged to improve this demo.'));
  assert.ok(f.includes('AI-generated from synthetic data'));
});

test('collapse toggle sets aria-expanded and hides the body', () => {
  const { panel, q } = setup(async () => okStream([]));
  panel.update('fnb', digest('fnb'));
  const toggle = q('ai-toggle')[0];
  const body = q('ai-body')[0];
  assert.equal(toggle.attrs['aria-expanded'], 'true');
  assert.equal(body.getAttribute('hidden'), null);
  toggle.listeners.click();
  assert.equal(toggle.attrs['aria-expanded'], 'false');
  assert.notEqual(body.getAttribute('hidden'), null);
  toggle.listeners.click();
  assert.equal(toggle.attrs['aria-expanded'], 'true');
  assert.equal(body.getAttribute('hidden'), null);
});

test('model output is rendered as text only (no innerHTML)', async () => {
  const { panel, send, q } = setup(async () => okStream(['<img src=x onerror=alert(1)>']));
  panel.update('fnb', digest('fnb'));
  await send('xss?');
  const bubble = q('ai-assistant')[0];
  assert.equal(bubble.textContent, '<img src=x onerror=alert(1)>');
  assert.ok(!('innerHTML' in bubble));
});

test('an answer longer than the proxy history cap is trimmed before it is sent back as history', async () => {
  const long = 'y'.repeat(2000);
  const { panel, send, reqs } = setup(async () => okStream([long]));
  panel.update('fnb', digest('fnb'));
  await send('first');
  await send('second');
  const h = reqs[1].body.history;
  assert.equal(h.length, 2);
  assert.ok(h[1].content.length <= 1500);
});
