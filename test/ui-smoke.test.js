// Renders tabs 4 and 5 against a minimal DOM stub (no browser, no dependencies).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildModel } = require('../src/model');
const { renderFan360 } = require('../src/ui/tab-fan360');
const { renderProfile } = require('../src/ui/tab-profile');
const { renderSegments } = require('../src/ui/tab-segments');
const { renderRecs } = require('../src/ui/tab-recs');
const { createSegmentState, DEFAULT_FILTERS } = require('../src/segments');
const { scaled, fmtCount, fmtMoney } = require('../src/format');
const { COPY } = require('../src/config');

const { makeNode, walk, find, install } = require('./dom-stub');
install();

const M = buildModel();
const ctxFor = (state, payload) => ({ model: M, state, goTo() {}, setState() {}, payload });

test('tab 4 renders parts, takeaways and a large tile', () => {
  const el = makeNode('div');
  renderFan360(el, M.views.fan360);
  const text = el.textContent;
  assert.ok(text.includes(M.views.fan360.funnel.totalLabel));
  assert.ok(text.includes(M.views.fan360.takeaways.valueBySystems));
  assert.equal(find(el, 'kpi-large').length, 1);
  assert.equal(find(el, 'takeaway').length, 4);
});

test('tab 5 renders every hero in both roles', () => {
  for (const h of ['H1', 'H2', 'H3', 'H4']) {
    const fan = M.fans.find((f) => f.heroId === h);
    for (const role of ['sales', 'privacy']) {
      const el = makeNode('div');
      renderProfile(el, ctxFor({ role, selectedFanId: fan.fanId }));
      assert.ok(el.textContent.includes(fan.name));
      assert.ok(!el.textContent.includes('-09-30'));
    }
  }
});

test('tab 5 defaults to H1, masks for sales, shows child join date for privacy', () => {
  const state = { role: 'sales', selectedFanId: null };
  const el = makeNode('div');
  renderProfile(el, ctxFor(state));
  assert.equal(state.selectedFanId, M.fans.find((f) => f.heroId === 'H1').fanId);
  const h4 = M.fans.find((f) => f.heroId === 'H4');
  const sales = makeNode('div');
  renderProfile(sales, ctxFor({ role: 'sales', selectedFanId: h4.fanId }));
  assert.ok(find(sales, 'pill-restricted').length > 0);
  assert.match(sales.textContent, /\d Kids Club members? \(restricted\)/);
  const priv = makeNode('div');
  renderProfile(priv, ctxFor({ role: 'privacy', selectedFanId: h4.fanId }));
  assert.equal(find(priv, 'pill-restricted').length, 0);
  assert.match(priv.textContent, /joined \d{4}-\d{2}-\d{2}/);
});

test('role toggle keeps the selected fan; payload selects a fan', () => {
  const h2 = M.fans.find((f) => f.heroId === 'H2');
  const state = { role: 'sales', selectedFanId: null };
  const el = makeNode('div');
  renderProfile(el, ctxFor(state, { fanId: h2.fanId }));
  assert.equal(state.selectedFanId, h2.fanId);
  const privBtn = find(el, 'role-btn')[1];
  privBtn.listeners.click();
  assert.equal(state.role, 'privacy');
  assert.equal(state.selectedFanId, h2.fanId);
  assert.ok(el.textContent.includes(h2.name));
});

const fresh = () => ({ role: 'sales', selectedFanId: null, segment: createSegmentState() });
const withAttr = (root, k, v) => { const out = []; walk(root, (x) => { if (x.attrs && x.attrs[k] === v) out.push(x); }); return out; };

test('tab 7 heading, notes, first card expanded, no forbidden wording', () => {
  const el = makeNode('div');
  renderRecs(el, ctxFor(fresh()));
  const text = el.textContent;
  assert.ok(text.includes(COPY.recsLabel));
  assert.ok(text.includes(COPY.recsProdNote));
  assert.ok(!/\bAI\b/.test(text));
  assert.equal(find(el, 'rec-body').length, 1);
  assert.equal(find(el, 'rec-open-btn').length, M.recommendations.length);
  const first = M.recommendations[0];
  assert.ok(find(el, 'rec-value')[0].textContent === fmtMoney(first.projectedValue));
  assert.ok(text.includes(first.evidence.segmentValue) && text.includes(first.evidence.baselineValue));
});

test('every card opens in the builder with identical size and eligible strings, and editing clears the banner', () => {
  for (const card of M.recommendations) {
    const state = fresh();
    let dest = null;
    const ctx = { model: M, state, goTo(t) { dest = t; }, setState() {}, payload: undefined };
    const recs = makeNode('div');
    renderRecs(recs, ctx);
    withAttr(recs, 'data-rec', card.id)[0].listeners.click();
    assert.equal(dest, 'segments');
    const seg = makeNode('div');
    renderSegments(seg, ctx);
    assert.equal(find(seg, 'seg-count')[0].textContent, fmtCount(scaled(card.matched)));
    assert.equal(find(seg, 'seg-eligible-email')[0].textContent, fmtCount(scaled(card.eligible)));
    const sizeStr = fmtCount(scaled(card.matched)), eligStr = fmtCount(scaled(card.eligible));
    assert.equal(find(seg, 'seg-count').length, 1);
    assert.equal(find(seg, 'seg-eligible').length, 1);
    assert.equal(find(seg, 'wf-eligible-value').length, 1);
    assert.equal(find(seg, 'wf-eligible-value')[0].textContent, eligStr);
    assert.ok(!seg.textContent.includes('Matched audience'));
    assert.ok(seg.textContent.includes(`From recommendation: ${card.name}`));
    assert.ok(find(seg, 'filter-chip').length > 0);
    // Edit a filter: banner goes away.
    const ctl = withAttr(seg, 'data-filter', 'keptTransferring2026')[0];
    ctl.checked = !state.segment.filters.keptTransferring2026;
    ctl.listeners.change();
    assert.equal(state.segment.fromRecommendation, null);
    assert.ok(!seg.textContent.includes('From recommendation'));
  }
});

test('every DEFAULT_FILTERS key has a control', () => {
  const seg = makeNode('div');
  renderSegments(seg, ctxFor(fresh()));
  for (const key of Object.keys(DEFAULT_FILTERS)) assert.ok(withAttr(seg, 'data-filter', key).length > 0, key);
});

test('zero-match audience shows 0 and the empty state with no NaN', () => {
  const state = fresh();
  const seg = makeNode('div');
  renderSegments(seg, ctxFor(state));
  const kids = withAttr(seg, 'data-filter', 'kidsClubHousehold')[0];
  kids.checked = true; kids.listeners.change();
  const max = withAttr(seg, 'data-filter', 'games2026Max')[0];
  max.value = '-1'; max.listeners.input();
  const text = seg.textContent;
  assert.equal(find(seg, 'seg-count')[0].textContent, '0');
  assert.ok(text.includes('No fans match these filters'));
  assert.ok(text.includes('$0'));
  assert.ok(!/NaN|Infinity|undefined/.test(text));
  // Add SMS: still clean.
  withAttr(seg, 'data-channel', 'sms')[0].listeners.click();
  assert.ok(!/NaN|Infinity|undefined/.test(seg.textContent));
});

test('multi-channel, SMS note, duplicate label, assumptions and save segment', () => {
  const state = fresh();
  const seg = makeNode('div');
  renderSegments(seg, ctxFor(state));
  for (const id of ['sms', 'push', 'social']) withAttr(seg, 'data-channel', id)[0].listeners.click();
  const text = seg.textContent;
  assert.ok(text.includes('Requires documented consent'));
  assert.ok(text.includes('Duplicate contacts (already merged by linkage)'));
  assert.ok(text.includes('average order $84') && text.includes('Purchases 3%'));
  assert.ok(text.includes('Combined revenue'));
  assert.ok(!/NaN|Infinity|undefined/.test(text));
  const save = find(seg, 'btn').find((b) => b.textContent === 'Save segment');
  save.listeners.click();
  assert.equal(state.savedSegments.length, 1);
  assert.equal(typeof state.savedSegments[0].matched, 'number');
  assert.ok(seg.textContent.includes('Saved segments'));
});

test('waterfall eligible equals pinned eligible for every selected channel', () => {
  const state = fresh();
  const seg = makeNode('div');
  renderSegments(seg, ctxFor(state));
  for (const id of ['sms', 'push', 'social']) withAttr(seg, 'data-channel', id)[0].listeners.click();
  const pinned = find(seg, 'seg-eligible').map((n) => n.textContent);
  const wf = find(seg, 'wf-eligible-value').map((n) => n.textContent);
  assert.equal(pinned.length, 4);
  assert.deepEqual(wf, pinned);
});

// ---- AI panel wiring (main.js) ----
const aiPanelMod = require('../src/ui/ai-panel');
const { SUGGESTED, TAB_IDS: AI_TABS } = require('../src/ai/digests');
const { setFilter } = require('../src/segments');

const savedDoc = globalThis.document;
globalThis.document = undefined; // main.js auto-mounts when a document exists; load it inert
const main = require('../src/ui/main');
globalThis.document = savedDoc;

function mkDoc(proxy) {
  const nodes = { tabbar: makeNode('nav'), app: makeNode('main'), 'ai-panel': makeNode('aside') };
  nodes['ai-panel'].setAttribute('hidden', '');
  return {
    nodes,
    createElement: makeNode,
    getElementById: (id) => nodes[id] || null,
    querySelector: (sel) => (sel === 'meta[name="ai-proxy"]' && proxy !== undefined ? { content: proxy } : null),
  };
}
function mountWith(proxy, fetchImpl) {
  const doc = mkDoc(proxy);
  globalThis.document = doc;
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, body: init && init.body ? JSON.parse(init.body) : null }); return fetchImpl ? fetchImpl(url, init) : new Response('{}', { status: 500 }); };
  const updates = [];
  const realCreate = aiPanelMod.createPanel;
  aiPanelMod.createPanel = (root, o) => { const p = realCreate(root, o); return { update(tab, d) { updates.push([tab, d]); return p.update(tab, d); } }; };
  main.state.tab = 'ticketing'; main.state.role = 'sales'; main.state.selectedFanId = null; main.state.segment = createSegmentState();
  main.mount(M);
  const restore = () => { globalThis.fetch = realFetch; aiPanelMod.createPanel = realCreate; globalThis.document = savedDoc; };
  return { doc, calls, updates, restore, panel: doc.nodes['ai-panel'] };
}

test('no proxy URL (meta absent or empty): panel stays hidden, no network call on any tab', () => {
  for (const proxy of [undefined, '']) {
    const t = mountWith(proxy);
    try {
      for (const id of AI_TABS) main.goTo(id);
      assert.equal(t.calls.length, 0, `proxy=${proxy}`);
      assert.notEqual(t.panel.getAttribute('hidden'), null);
      assert.equal(find(t.panel, 'ai-header').length, 0);
      assert.equal(t.updates.length, 0);
    } finally { t.restore(); }
  }
});

test('proxy URL set: panel shows and update runs once per tab switch with the matching tab id', () => {
  const t = mountWith('https://w.example');
  try {
    assert.equal(t.panel.getAttribute('hidden'), null);
    assert.deepEqual(t.updates.map((u) => u[0]), ['ticketing']);
    t.updates.length = 0;
    for (const id of AI_TABS) main.goTo(id);
    assert.deepEqual(t.updates.map((u) => u[0]), AI_TABS);
    for (const [tab, d] of t.updates) assert.equal(d.tab, tab);
    assert.equal(t.calls.length, 0, 'switching tabs never calls the network');
    main.goTo('fnb');
    assert.equal(find(t.panel, 'ai-suggest')[0].textContent, SUGGESTED.fnb[0]);
  } finally { t.restore(); }
});

test('tab 6: analyze button calls /analyze once with a digest that reflects current filters', async () => {
  const reply = () => new Response(JSON.stringify({ summary: 'LIVE SUMMARY', action: 'LIVE ACTION' }), { status: 200 });
  const t = mountWith('https://w.example', reply);
  try {
    main.state.segment = setFilter(createSegmentState(), 'groupOutingsMin', 2);
    main.goTo('segments');
    assert.equal(find(t.panel, 'ai-analyze').length, 1);
    await find(t.panel, 'ai-analyze')[0].listeners.click();
    assert.equal(t.calls.length, 1);
    assert.equal(t.calls[0].url, 'https://w.example/analyze');
    assert.ok(t.calls[0].body.digest.facts.some((f) => f.label === 'Filter: groupOutingsMin'));
    const text = t.panel.textContent;
    assert.ok(text.includes('LIVE SUMMARY') && text.includes('LIVE ACTION') && text.includes('Generated live for this segment'));
    main.goTo('fnb');
    assert.equal(find(t.panel, 'ai-analyze').length, 0, 'button only on tab 6');
  } finally { t.restore(); }
});

test('tab 6 and tab 5 changes notify the panel so the digest and stream stay current', () => {
  const t = mountWith('https://w.example');
  try {
    main.goTo('segments');
    t.updates.length = 0;
    const ctl = withAttr(t.doc.nodes.app, 'data-filter', 'keptTransferring2026')[0];
    ctl.checked = true;
    ctl.listeners.change();
    assert.equal(t.updates.length, 1);
    assert.equal(t.updates[0][0], 'segments');
    assert.ok(t.updates[0][1].facts.some((f) => f.label === 'Filter: keptTransferring2026'));
    main.goTo('profile');
    t.updates.length = 0;
    find(t.doc.nodes.app, 'role-btn')[1].listeners.click();
    assert.equal(t.updates.length, 1);
    assert.equal(t.updates[0][0], 'profile');
    assert.ok(t.updates[0][1].facts.some((f) => f.label === 'Role view' && /Privacy/i.test(f.value)));
  } finally { t.restore(); }
});
