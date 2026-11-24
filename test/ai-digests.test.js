const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildModel } = require('../src/model');
const { buildDigest, digestBytes, SUGGESTED, TAB_IDS } = require('../src/ai/digests');
const { createSegmentState, setFilter } = require('../src/segments');

const M = buildModel();
const ctx = (over = {}) => ({ model: M, state: { role: 'sales', selectedFanId: null, segment: createSegmentState(), ...over } });

test('digest for each tab is stable', () => {
  for (const t of TAB_IDS) assert.deepEqual(buildDigest(t, ctx()), buildDigest(t, ctx()), t);
});

test('digest covers every chart title on tabs 1 to 4', () => {
  for (const t of ['ticketing', 'fnb', 'groups']) {
    const titles = buildDigest(t, ctx()).charts.map((c) => c.title);
    for (const c of M.views[t].charts) assert.ok(titles.includes(c.title), `${t}: ${c.title}`);
  }
  const f = M.views.fan360;
  const titles = buildDigest('fan360', ctx()).charts.map((c) => c.title);
  for (const t of ['Linkage funnel: source records to resolved fans', 'How each link was made', f.overlap.title, f.valueBySystems.title]) {
    assert.ok(titles.includes(t), t);
  }
  assert.equal(titles.length, 4);
});

test('digest under 6000 bytes for every tab', () => {
  for (const t of TAB_IDS) {
    for (const role of ['sales', 'privacy']) assert.ok(digestBytes(buildDigest(t, ctx({ role }))) <= 6000, `${t} ${role} ${digestBytes(buildDigest(t, ctx({ role })))}`);
  }
});

test('facts use displayed formatting', () => {
  for (const t of ['ticketing', 'fnb', 'groups', 'fan360']) {
    const facts = buildDigest(t, ctx()).facts;
    for (const k of M.views[t].kpis) assert.ok(facts.some((f) => f.label === k.label && f.value === k.value), `${t}: ${k.label}`);
  }
});

test('chart series are capped at 12 labels', () => {
  for (const t of TAB_IDS) for (const c of buildDigest(t, ctx()).charts) {
    assert.ok(c.labels.length <= 12, `${t}/${c.id}`);
    for (const s of c.series) assert.equal(s.data.length, c.labels.length);
  }
});

test('profile digest includes only fields shown for state.role', () => {
  const fan = M.fans.find((f) => f.heroId === 'H4');
  const sales = JSON.stringify(buildDigest('profile', ctx({ role: 'sales', selectedFanId: fan.fanId })));
  const privacy = JSON.stringify(buildDigest('profile', ctx({ role: 'privacy', selectedFanId: fan.fanId })));
  const restricted = [fan.emails[0], fan.phones[0], fan.zip, ...fan.kidsClubChildren.map((k) => k.joinDate)].filter(Boolean);
  assert.ok(restricted.length >= 2);
  for (const s of restricted) {
    assert.ok(!sales.includes(s), `sales leaks ${s}`);
    assert.ok(privacy.includes(s), `privacy missing ${s}`);
  }
});

test('segments digest reflects filters', () => {
  const a = buildDigest('segments', ctx());
  const b = buildDigest('segments', ctx({ segment: setFilter(createSegmentState(), 'groupOutingsMin', 2) }));
  assert.notDeepEqual(a.facts, b.facts);
  assert.ok(b.facts.some((f) => f.label === 'Filter: groupOutingsMin'));
});

test('derived contains period-over-period deltas for ticketing', () => {
  const d = buildDigest('ticketing', ctx());
  const view = M.views.ticketing;
  const plan = view.charts.find((c) => c.id === 'planMix');
  for (const s of plan.series) assert.ok(d.derived.some((x) => x.label.includes(s.name) && /^(up|down) \d+ percent$|^flat/.test(x.value)), s.name);
  const tr = view.charts.find((c) => c.id === 'transfers').series[0];
  const n = tr.data.length;
  const pc = Math.round(((tr.data[n - 1] - tr.data[n - 2]) / tr.data[n - 2]) * 100);
  const want = `${pc > 0 ? 'up' : 'down'} ${Math.abs(pc)} percent`;
  assert.ok(d.derived.some((x) => x.label.includes('Transfers sent') && x.value === want));
});

test('suggested questions exist for all 7 tabs, 3 to 4 each', () => {
  assert.equal(TAB_IDS.length, 7);
  for (const t of TAB_IDS) assert.ok(SUGGESTED[t].length >= 3 && SUGGESTED[t].length <= 4, t);
});

test('no reserved figure in any digest or suggested question', { skip: !process.env.RESERVED_FIGURES_FILE && 'RESERVED_FIGURES_FILE not set' }, () => {
  const reserved = require('node:fs').readFileSync(process.env.RESERVED_FIGURES_FILE, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
  const esc = (r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const texts = [...TAB_IDS.map((t) => JSON.stringify(buildDigest(t, ctx()))), ...Object.values(SUGGESTED).flat()];
  for (const s of texts) for (const r of reserved) assert.ok(!new RegExp('(^|[^0-9.,$])' + esc(r) + '($|[^0-9])').test(s), `reserved ${r}`);
});

test('recs digest carries each rule and value assumption so "how is it calculated" is answerable', () => {
  const d = buildDigest('recs', ctx());
  for (const r of M.recommendations) {
    assert.ok(d.facts.some((f) => f.label === `${r.name}: rule` && f.value === r.ruleText), `rule ${r.id}`);
    assert.ok(d.facts.some((f) => f.label === `${r.name}: value assumption` && f.value === r.valueAssumption), `assumption ${r.id}`);
  }
});

test('segments digest carries the stated assumptions for each selected channel', () => {
  const { assumptionText } = require('../src/segments');
  const { CHANNELS } = require('../src/config');
  const state = { ...createSegmentState(), channelIds: ['email', 'sms'] };
  const d = buildDigest('segments', ctx({ segment: state }));
  for (const id of ['email', 'sms']) {
    const ch = CHANNELS.find((c) => c.id === id);
    assert.ok(d.facts.some((f) => f.label === `${ch.label}: assumptions` && f.value === assumptionText(ch)), id);
  }
  assert.ok(!d.facts.some((f) => f.label === 'Team app push: assumptions'));
});
