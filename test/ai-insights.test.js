const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildModel } = require('../src/model');
const { buildDigest, TAB_IDS } = require('../src/ai/digests');
const { numbersIn, checkInsight } = require('../scripts/lib/numcheck');
const { createSegmentState } = require('../src/segments');

const real = path.join(__dirname, '..', 'src', 'insights.json');
const fixture = path.join(__dirname, 'fixtures', 'insights-fixture.json');
const doc = JSON.parse(fs.readFileSync(fs.existsSync(real) ? real : fixture, 'utf8'));
const M = buildModel();
const digestFor = (tab) => buildDigest(tab, { model: M, state: { role: 'sales', selectedFanId: null, segment: createSegmentState() } });

test('numbersIn parses money, percent, K/M and separators', () => {
  assert.deepEqual(numbersIn('$1.2M'), [1200000]);
  assert.deepEqual(numbersIn('up 38% of fans'), [38]);
  assert.deepEqual(numbersIn('2,450 fans'), [2450]);
  assert.deepEqual(numbersIn('worth 3.1x more'), [3.1]);
  assert.deepEqual(numbersIn('19.9K and 161K, then 9 percent'), [19900, 161000, 9]);
  assert.deepEqual(numbersIn('in 2025, 3 times'), [2025, 3]);
});

test('checkInsight accepts rounded digest values and rejects invented ones', () => {
  const digest = { tab: 't', title: 'T', facts: [{ label: 'Share', value: '38.4%' }, { label: 'Spend', value: '$1.24M' }], charts: [{ id: 'a', title: 'A', unit: 'count', labels: ['x'], series: [{ name: 's', data: [2450] }] }], derived: [] };
  const mk = (summary) => ({ tab: 't', summary, trend: 'ok', action: 'ok', sources: ['a', 'a'] });
  assert.deepEqual(checkInsight(mk('Share is 38% and spend $1.2M across 2,450 fans.'), digest), { ok: true, offenders: [] });
  assert.deepEqual(checkInsight(mk('Share is 45%.'), digest), { ok: false, offenders: [45] });
  assert.equal(checkInsight(mk('Share is 38.9%.'), digest).ok, false);
});

test('insights.json shape', () => {
  assert.ok(Array.isArray(doc.insights) && doc.insights.length > 0);
  for (const i of doc.insights) {
    assert.ok(TAB_IDS.includes(i.tab), i.tab);
    for (const k of ['summary', 'trend', 'action']) assert.ok(typeof i[k] === 'string' && i[k].trim(), `${i.tab}.${k}`);
    assert.ok(i.sources.length >= 2, `${i.tab} sources`);
    const ids = digestFor(i.tab).charts.map((c) => c.id);
    for (const s of i.sources) assert.ok(ids.includes(s), `${i.tab}: unknown source ${s}`);
  }
});

test('insights numbers all pass checkInsight against fresh digests', () => {
  for (const i of doc.insights) assert.deepEqual(checkInsight(i, digestFor(i.tab)), { ok: true, offenders: [] }, i.tab);
});

test('insights contain no reserved figures', { skip: !process.env.RESERVED_FIGURES_FILE && 'RESERVED_FIGURES_FILE not set' }, () => {
  const reserved = fs.readFileSync(process.env.RESERVED_FIGURES_FILE, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
  const esc = (r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const i of doc.insights) {
    const text = [i.summary, i.trend, i.action].join(' ');
    for (const r of reserved) assert.ok(!new RegExp('(^|[^0-9.,$])' + esc(r) + '($|[^0-9])').test(text), `${i.tab}: reserved ${r}`);
  }
});

test('all 7 tabs covered', { skip: process.env.INSIGHTS_REQUIRED !== '1' && 'release gate only (INSIGHTS_REQUIRED=1)' }, () => {
  assert.ok(fs.existsSync(real), 'src/insights.json missing');
  assert.deepEqual(doc.insights.map((i) => i.tab).sort(), TAB_IDS.slice().sort());
});
