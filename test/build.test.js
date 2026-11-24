const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { COPY } = require('../src/config');

const root = path.join(__dirname, '..');
execSync('node build.js', { cwd: root });
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('no external URLs', () => {
  assert.equal((html.match(/(src|href)=["']https?:/g) || []).length, 0);
});
test('noindex', () => {
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
});
test('vendor + footer present', () => {
  assert.match(html, /src="vendor\/chart\.umd\.min\.js"/);
  assert.ok(html.includes(COPY.footer));
});
test('footnote and chip present, wordmark relative', () => {
  assert.ok(html.includes(COPY.footnote));
  assert.ok(html.includes(COPY.chip));
  assert.match(html, /src="assets\/wordmark\.png"/);
});
test('all template slots filled', () => {
  assert.ok(!html.includes('{{'));
});

test('ai panel container present and hidden by default', () => {
  assert.ok(html.includes('<aside id="ai-panel" hidden'));
});
test('proxy meta slot is filled, empty by default', () => {
  assert.ok(html.includes('<meta name="ai-proxy" content="">'));
  assert.ok(!html.includes('{{'));
});
test('no api key shaped strings', () => {
  assert.ok(!/sk-[A-Za-z0-9_-]{16,}/.test(html));
});

test('built with AI_PROXY_URL: URL appears once, still no external src/href', () => {
  const out = execSync('node build.js', { cwd: root, env: { ...process.env, AI_PROXY_URL: 'https://example.workers.dev' } });
  const built = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  try {
    assert.equal(built.split('https://example.workers.dev').length - 1, 1);
    assert.equal((built.match(/(src|href)=["']https?:/g) || []).length, 0);
    assert.ok(built.includes('<meta name="ai-proxy" content="https://example.workers.dev">'));
  } finally {
    execSync('node build.js', { cwd: root });
  }
});

test('insights.json is embedded when present, empty array otherwise', () => {
  const { bundledInsights } = require('../build');
  assert.deepEqual(bundledInsights(null), []);
  const doc = { generatedAt: 'x', model: 'm', insights: [{ tab: 'fnb', summary: 'S', trend: 'T', action: 'A', sources: ['a', 'b'] }] };
  assert.deepEqual(bundledInsights(JSON.stringify(doc)), doc.insights);
  assert.deepEqual(bundledInsights('not json'), []);
});

test('bundle has no regex lookbehind (older Safari rejects the whole script)', () => {
  assert.ok(!/\(\?<[!=]/.test(html));
});
