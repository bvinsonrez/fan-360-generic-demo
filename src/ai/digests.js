// Compact per-tab digests for the AI panel. Built from the existing view models, never recomputed:
// facts and chart values are exactly what the screen shows, so the model quotes rather than calculates.
const { CHANNELS, SCALE } = require('../config');
const { scaled, fmtCount, fmtMoney, fmtPct } = require('../format');
const { applyFilters, consentWaterfall, projectResults, projectionDisplay, assumptionText, DEFAULT_FILTERS } = require('../segments');
const { fanProfileView } = require('../views-profile');

const TAB_IDS = ['ticketing', 'fnb', 'groups', 'fan360', 'profile', 'segments', 'recs'];
const TITLES = {
  ticketing: 'Ticketing & Entry', fnb: 'F&B & Retail', groups: 'Groups & Experiences', fan360: 'Fan 360',
  profile: 'Individual View', segments: 'Segment Builder', recs: 'Segment Recommendations',
};
const MAX_LABELS = 12;

const SUGGESTED = {
  ticketing: ['Which plan type is growing fastest?', 'What happened to ticket transfers this season?', 'Where are fans entering the park?', 'What can ticketing data not tell us about these fans?'],
  fnb: ['Which category drives the most F&B revenue?', 'How much F&B spend can we tie to a named fan?', 'How do mobile orders compare with the stands?', 'What can F&B data not tell us?'],
  groups: ['How many group attendees do we know by name?', 'Which group types are growing?', 'How do premium bookings compare year over year?', 'What happens after a group outing?'],
  fan360: ['Why does linking the systems matter?', 'How much more is a multi-system fan worth?', 'How confident are these matches?', 'How many duplicate contacts did linking remove?'],
  profile: ['Summarize this fan in two sentences.', 'What is this fan likely to respond to?', 'Which systems know this fan?', 'What can this role not see?'],
  segments: ['How many of these fans can we actually contact?', 'Why does consent remove so many fans?', 'Which channel looks strongest for this segment?', 'What would you change in this segment?'],
  recs: ['Which segment should we start with and why?', 'What drives the top segment\'s projected value?', 'How is the projected value calculated?', 'Which segment is the riskiest bet?'],
};

const utf8Len = (s) => new TextEncoder().encode(s).length; // works in the browser bundle and in Node
const digestBytes = (d) => utf8Len(JSON.stringify(d));

const isYear = (l) => /^\d{4}$/.test(String(l));
const pctChange = (last, prior) => (prior ? Math.round(((last - prior) / prior) * 100) : null);
// Spelled out ('9 percent', not '9%') so a delta can never collide with a reserved on-screen figure token.
const signed = (n) => (n === 0 ? 'flat, 0 percent' : `${n > 0 ? 'up' : 'down'} ${Math.abs(n)} percent`);

function chartFrom(c) {
  const keep = (a) => a.slice(-MAX_LABELS);
  return {
    id: c.id, title: c.title, unit: c.unit,
    labels: keep(c.labels.map(String)),
    series: c.series.map((s) => ({ name: s.name, data: keep(s.data) })),
  };
}

// Whole-percent change between the last two seasons, one entry per series (or one total for season-per-series charts).
function seasonDeltas(c) {
  const out = [];
  const sum = (a) => a.reduce((x, y) => x + (y === null ? 0 : y), 0);
  if (c.labels.length >= 2 && c.labels.every(isYear)) {
    const n = c.labels.length;
    for (const s of c.series) {
      const p = pctChange(s.data[n - 1], s.data[n - 2]);
      if (p !== null) out.push({ label: `${c.title}, ${s.name}: ${c.labels[n - 1]} vs ${c.labels[n - 2]}`, value: signed(p) });
    }
  } else if (c.seasonSeries && c.series.length >= 2) {
    const [a, b] = c.series.slice(-2);
    const p = c.id === 'attendanceByGame'
      ? pctChange(sum(b.data) / b.data.filter((v) => v !== null).length, sum(a.data) / a.data.filter((v) => v !== null).length)
      : pctChange(sum(b.data), sum(a.data));
    if (p !== null) out.push({ label: `${c.title}, ${c.id === 'attendanceByGame' ? 'average per game' : 'total'}: ${b.name} vs ${a.name}`, value: signed(p) });
  }
  return out;
}

function systemsDigest(tab, view) {
  return {
    tab, title: TITLES[tab],
    facts: view.kpis.flatMap((k) => [{ label: k.label, value: k.value }, ...(k.note ? [{ label: `${k.label} (note)`, value: k.note }] : [])]),
    charts: view.charts.map(chartFrom),
    derived: view.charts.flatMap(seasonDeltas),
  };
}

function fan360Digest(view) {
  const parts = (id, title, v) => ({
    id, title, unit: 'count', labels: v.names.slice(), series: [{ name: 'Count', data: v.labels.map((l, i) => v.parts[i]) }],
  });
  return {
    tab: 'fan360', title: TITLES.fan360,
    facts: [
      ...view.kpis.flatMap((k) => [{ label: k.label, value: k.value }, ...(k.note ? [{ label: `${k.label} (note)`, value: k.note }] : [])]),
      { label: 'Source records', value: view.funnel.totalLabel },
      ...view.funnel.names.map((n, i) => ({ label: n, value: view.funnel.labels[i] })),
      ...view.matchBreakdown.names.map((n, i) => ({ label: `Links: ${n}`, value: view.matchBreakdown.labels[i] })),
    ],
    charts: [
      parts('funnel', 'Linkage funnel: source records to resolved fans', view.funnel),
      parts('matchBreakdown', 'How each link was made', view.matchBreakdown),
      chartFrom(view.overlap), chartFrom(view.valueBySystems),
    ],
    derived: Object.entries(view.takeaways).map(([k, v]) => ({ label: `Takeaway, ${k}`, value: v })),
  };
}

function profileDigest(ctx) {
  const { model, state } = ctx;
  const fan = (state.selectedFanId && model.fanById.get(state.selectedFanId)) || model.fans.find((f) => f.heroId === 'H1');
  const p = fanProfileView(fan, state.role, model.world);
  const events = p.swimlanes.map((l) => ({ id: l.system, n: l.events.length }));
  const bySource = {};
  for (const s of p.sources) bySource[s.source] = (bySource[s.source] || 0) + 1;
  return {
    tab: 'profile', title: TITLES.profile,
    facts: [
      { label: 'Fan', value: p.header.name }, { label: 'Role view', value: p.header.roleLabel },
      { label: 'Systems', value: String(p.header.systems) }, { label: 'Match confidence', value: String(p.header.confidence) },
      ...p.fields.map((f) => ({ label: `${f.group}: ${f.label}`, value: f.value })),
      ...p.household.map((h) => ({ label: h.label, value: h.value })),
    ],
    charts: [
      { id: 'eventsBySystem', title: 'Recorded events by system', unit: 'count', labels: events.map((e) => e.id), series: [{ name: 'Events', data: events.map((e) => e.n) }] },
      { id: 'recordsBySource', title: 'Source records linked to this fan', unit: 'count', labels: Object.keys(bySource), series: [{ name: 'Records', data: Object.values(bySource) }] },
    ],
    derived: [],
  };
}

function activeFilters(filters) {
  const out = [];
  for (const [k, v] of Object.entries(filters)) {
    const d = DEFAULT_FILTERS[k];
    if (JSON.stringify(v) === JSON.stringify(d)) continue;
    out.push({ label: `Filter: ${k}`, value: Array.isArray(v) ? v.join(', ') : String(v) });
  }
  return out;
}

function segmentsDigest(ctx) {
  const { model, state } = ctx;
  const seg = state.segment;
  const matched = applyFilters(model.fans, seg.filters);
  const facts = [{ label: 'Fans matching filters', value: fmtCount(scaled(matched.length)) }, ...activeFilters(seg.filters)];
  const charts = [];
  const rev = { labels: [], data: [] };
  seg.channelIds.forEach((id, i) => {
    const ch = CHANNELS.find((c) => c.id === id);
    const w = consentWaterfall(matched, id);
    const proj = projectResults(w.eligible, [id]);
    const disp = projectionDisplay(proj).perChannel[0];
    facts.push({ label: `Eligible after consent, ${ch.label}`, value: fmtCount(scaled(w.eligible)) });
    for (const r of disp.rows) facts.push({ label: `${ch.label}: ${r.label}`, value: r.value });
    facts.push({ label: `${ch.label}: assumptions`, value: assumptionText(ch) });
    rev.labels.push(ch.label); rev.data.push(Math.round(scaled(proj.perChannel[0].revenue)));
    if (i === 0) {
      charts.push({
        id: 'waterfall', title: `Consent waterfall, ${ch.label}`, unit: 'count',
        labels: ['Eligible after consent', ...w.steps.map((s) => s.label)],
        series: [{ name: 'Fans', data: w.display.parts }],
      });
    }
  });
  charts.push({ id: 'projectedRevenue', title: 'Projected revenue by channel', unit: 'money', labels: rev.labels, series: [{ name: 'Revenue', data: rev.data }] });
  return { tab: 'segments', title: TITLES.segments, facts, charts, derived: [] };
}

function recsDigest(model) {
  const recs = model.recommendations;
  return {
    tab: 'recs', title: TITLES.recs,
    facts: recs.flatMap((r) => [
      { label: r.name, value: `${fmtCount(scaled(r.matched))} fans match, ${fmtCount(scaled(r.eligible))} eligible by email, projected ${fmtMoney(r.projectedValue)}` },
      { label: `${r.name}: evidence`, value: `${r.evidence.label}: ${r.evidence.segmentValue} vs ${r.evidence.baselineValue}` },
      { label: `${r.name}: rule`, value: r.ruleText },
      { label: `${r.name}: value assumption`, value: r.valueAssumption },
    ]),
    charts: [
      { id: 'projectedValue', title: 'Projected value by segment', unit: 'money', labels: recs.map((r) => r.name), series: [{ name: 'Projected value', data: recs.map((r) => Math.round(r.projectedValue)) }] },
      { id: 'eligibleBySegment', title: 'Fans eligible by email, by segment', unit: 'count', labels: recs.map((r) => r.name), series: [{ name: 'Eligible fans', data: recs.map((r) => scaled(r.eligible)) }] },
    ],
    derived: [],
  };
}

function buildDigest(tabId, ctx) {
  const { model } = ctx;
  switch (tabId) {
    case 'ticketing': case 'fnb': case 'groups': return systemsDigest(tabId, model.views[tabId]);
    case 'fan360': return fan360Digest(model.views.fan360);
    case 'profile': return profileDigest(ctx);
    case 'segments': return segmentsDigest(ctx);
    case 'recs': return recsDigest(model);
    default: throw new Error(`Unknown tab ${tabId}`);
  }
}

module.exports = { buildDigest, digestBytes, SUGGESTED, TAB_IDS };
