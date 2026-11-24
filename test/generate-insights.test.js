const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildRequest, extractText, callModel } = require('../scripts/generate-insights');

const script = path.join(__dirname, '..', 'scripts', 'generate-insights.js');
const messages = [
  { role: 'system', content: 'SYS' },
  { role: 'user', content: 'digest please' },
  { role: 'assistant', content: 'first try' },
  { role: 'user', content: 'fix it' },
];

test('buildRequest targets Anthropic with the right headers', () => {
  const { url, init } = buildRequest(messages, { ANTHROPIC_API_KEY: 'test-key-not-real' });
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.deepEqual(init.headers, { 'x-api-key': 'test-key-not-real', 'anthropic-version': '2023-06-01', 'content-type': 'application/json' });
  assert.equal(init.method, 'POST');
  assert.equal(buildRequest(messages, { ANTHROPIC_API_KEY: 'k', UPSTREAM_URL: 'http://localhost:9/x' }).url, 'http://localhost:9/x');
});

test('buildRequest body: system is top-level, no sampling params, no thinking, not streaming', () => {
  const body = JSON.parse(buildRequest(messages, { ANTHROPIC_API_KEY: 'k' }).init.body);
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.equal(body.max_tokens, 4000);
  assert.equal(body.system, 'SYS');
  assert.deepEqual(body.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.deepEqual(body.output_config, { effort: 'medium' });
  for (const k of ['thinking', 'stream', 'temperature', 'top_p', 'top_k']) assert.ok(!(k in body), k);
  assert.equal(JSON.parse(buildRequest(messages, { ANTHROPIC_API_KEY: 'k', MODEL: 'claude-opus-5-5' }).init.body).model, 'claude-opus-5-5');
});

test('extractText finds the text block, not content[0]', () => {
  assert.equal(extractText({ content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: '{"a":1}' }] }), '{"a":1}');
  assert.throws(() => extractText({ content: [{ type: 'thinking', thinking: 'hm' }] }));
  assert.throws(() => extractText({}));
});

test('callModel posts the Anthropic request and returns the text block', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'hello' }] }), { status: 200 }); };
  process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
  const out = await callModel(messages, fetchImpl);
  assert.equal(out, 'hello');
  assert.equal(calls.length, 1);
  assert.ok(!('Authorization' in calls[0].init.headers));
});

test('callModel surfaces upstream errors', async () => {
  await assert.rejects(callModel(messages, async () => new Response('nope', { status: 401 })), /401/);
});

test('missing key error names ANTHROPIC_API_KEY', () => {
  const r = spawnSync(process.execPath, [script], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ANTHROPIC_API_KEY/);
});

test('generator source has no OpenRouter or Bearer leftovers', () => {
  const src = fs.readFileSync(script, 'utf8');
  assert.ok(!/openrouter|Bearer/i.test(src));
});

test('system prompt carries the formatting and grounding rules', () => {
  const { SYSTEM } = require('../scripts/generate-insights');
  for (const frag of ['K and M', 'follow directly from the digest', 'default segment', 'never write them']) assert.ok(SYSTEM.includes(frag), frag);
});
