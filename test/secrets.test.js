const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const tracked = () => execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
  .filter((f) => fs.existsSync(path.join(root, f)));
const textOf = (f) => {
  const buf = fs.readFileSync(path.join(root, f));
  return buf.includes(0) ? null : buf.toString('utf8'); // skip binaries (png etc.)
};

// Built from parts so this file does not trip its own scan.
const ENV_NAME = 'ANTHROPIC_API' + '_KEY';
const ENV_VALUE = new RegExp(ENV_NAME + '=(?!\\$\\()(?!["\']?\\s*$)\\S', 'm'); // a literal value; empty and $(keychain lookup) are fine

test('no key-shaped strings in tracked files', () => {
  const hits = [];
  for (const f of tracked()) {
    const t = textOf(f);
    if (t === null) continue;
    if (/sk-[A-Za-z0-9_-]{16,}/.test(t)) hits.push(`${f}: key-shaped string`);
    if (ENV_VALUE.test(t)) hits.push(`${f}: ${ENV_NAME}= with a value`);
  }
  assert.deepEqual(hits, []);
});

test('the value check catches a literal and allows keychain form and empty', () => {
  assert.ok(ENV_VALUE.test(`${ENV_NAME}=abc123`));
  assert.ok(ENV_VALUE.test(`  ${ENV_NAME}=sk-ant-xyz npm run insights`));
  assert.ok(!ENV_VALUE.test(`${ENV_NAME}=$(security find-generic-password -s anthropic-fan360 -w) npm run insights`));
  assert.ok(!ENV_VALUE.test(`${ENV_NAME}=\n`));
  assert.ok(!ENV_VALUE.test(`${ENV_NAME}=`));
});

test('.dev.vars is gitignored', () => {
  for (const f of ['worker/.dev.vars', '.dev.vars', 'worker/node_modules/x', 'worker/.wrangler/x']) {
    assert.equal(spawnSync('git', ['check-ignore', '-q', f], { cwd: root }).status, 0, f);
  }
});

test('.dev.vars.example names the secrets with no values', () => {
  const t = fs.readFileSync(path.join(root, 'worker', '.dev.vars.example'), 'utf8');
  assert.match(t, new RegExp(`^${ENV_NAME}=$`, 'm'));
  assert.match(t, /^IP_SALT=$/m);
});

test('wrangler.toml binds DB and sets the Anthropic defaults', () => {
  const t = fs.readFileSync(path.join(root, 'worker', 'wrangler.toml'), 'utf8');
  assert.match(t, /name = "fan360-ai"/);
  assert.match(t, /main = "src\/index\.js"/);
  assert.match(t, /binding = "DB"/);
  assert.match(t, /MODEL = "claude-haiku-5-5"/);
  assert.match(t, /UPSTREAM_URL = "https:\/\/api\.anthropic\.com\/v1\/messages"/);
  assert.ok(!/openrouter/i.test(t));
});

test('runbook: Anthropic steps, key warning, keychain form, plain style', () => {
  const t = fs.readFileSync(path.join(root, 'docs', 'AI-PANEL-RUNBOOK.md'), 'utf8');
  assert.ok(t.includes('platform.claude.com'));
  assert.ok(t.includes(`wrangler secret put ${ENV_NAME}`));
  assert.ok(t.includes('security find-generic-password -s anthropic-fan360 -w'));
  assert.match(t, /shell profile/i);
  assert.ok(!/openrouter/i.test(t));
  assert.ok(!/—| - /.test(t), 'no em dashes or spaced hyphens');
});

test('runbook order: tests and leakcheck come before the proxy build, which is last before the push', () => {
  const t = fs.readFileSync(path.join(root, 'docs', 'AI-PANEL-RUNBOOK.md'), 'utf8');
  const at = (s) => { const i = t.indexOf(s); assert.ok(i >= 0, s); return i; };
  const insights = at('npm run insights');
  const tests = at('npm test');
  const leak = at('leakcheck.sh');
  const build = at('AI_PROXY_URL=<worker url> npm run build');
  const push = at('Push.');
  assert.ok(insights < tests && tests < leak && leak < build && build < push);
  assert.match(t, /npm test.{0,200}rebuilds/s);
});

test('runbook D1 schema step runs from worker/ with a relative file', () => {
  const t = fs.readFileSync(path.join(root, 'docs', 'AI-PANEL-RUNBOOK.md'), 'utf8');
  assert.ok(t.includes('wrangler d1 execute fan360-ai --file schema.sql --remote'));
  assert.ok(!t.includes('--file worker/schema.sql --remote'));
});
