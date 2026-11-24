#!/usr/bin/env node
// Build-time insight generator: one model call per tab, number-checked against the digest.
// Usage: ANTHROPIC_API_KEY=$(security find-generic-password -s anthropic-fan360 -w) node scripts/generate-insights.js [--tab <id>]
// Env: MODEL, UPSTREAM_URL, RESERVED_FIGURES_FILE (optional extra guard). Never export the key in a shell profile.
const fs = require('node:fs');
const path = require('node:path');
const { buildModel } = require('../src/model');
const { buildDigest, TAB_IDS } = require('../src/ai/digests');
const { checkInsight } = require('./lib/numcheck');
const { createSegmentState } = require('../src/segments');

const OUT = path.join(__dirname, '..', 'src', 'insights.json');
const DEFAULT_UPSTREAM = 'https://api.anthropic.com/v1/messages';
const DEFAULT_MODEL = 'claude-haiku-5-5';
const MAX_RETRIES = 2;

const SYSTEM = [
  'You write short executive insights for a sales demo dashboard about a fictional baseball club. All data is synthetic.',
  'You receive a JSON digest of one dashboard tab. Reply with JSON only: {"summary": string, "trend": string, "action": string, "sources": string[]}.',
  'Rules: summary is one or two sentences. trend is one sentence about a change or pattern. action is one sentence recommending a next step.',
  'Each claim must draw on two or more charts; sources lists the ids of the charts you used (at least 2, ids must exist in the digest).',
  'Use only numbers that appear in the digest (facts, derived, chart data), written the way the digest writes them or rounded from them. Never calculate new figures.',
  'Write numbers the way a dashboard shows them: use K and M for thousands and millions (524K, $2.9M), never a bare number of 1,000 or more such as 523875, and quote percentages as the digest does.',
  'Every claim and every recommended action must follow directly from the digest. Do not infer causes, name contact channels the digest does not list, or say something is the "largest", "fastest" or "most" unless the digest states or shows it. Where the digest says low-confidence links are shown but not merged, do not suggest merging them.',
  'For the segments tab the digest is the default segment (all fans, email only); say "in this default segment" rather than describing all channels or all fans generally.',
  'Chart ids (such as knownVsHeadcount) are for the sources list only; never write them in the summary, trend or action. Refer to a chart by what it shows.',
  'Write plainly. No em dashes, no hyphen used as a dash, no markdown, no filler.',
].join(' ');

function reservedList() {
  const f = process.env.RESERVED_FIGURES_FILE;
  return f ? fs.readFileSync(f, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean) : [];
}

function reservedHits(insight, reserved) {
  const esc = (r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const text = [insight.summary, insight.trend, insight.action].join(' ');
  return reserved.filter((r) => new RegExp('(^|[^0-9.,$])' + esc(r) + '($|[^0-9])').test(text));
}

// Anthropic Messages request: system is a top-level field, never a message. No sampling params (the API rejects them),
// no thinking field (default), effort medium.
function buildRequest(messages, env = process.env) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  const body = {
    model: env.MODEL || DEFAULT_MODEL,
    max_tokens: 4000,
    system,
    messages: messages.filter((m) => m.role !== 'system'),
    output_config: { effort: 'medium' },
  };
  return {
    url: env.UPSTREAM_URL || DEFAULT_UPSTREAM,
    init: {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  };
}

// The reply may lead with a non-text block; find the text one.
function extractText(json) {
  const block = Array.isArray(json && json.content) ? json.content.find((c) => c && c.type === 'text') : undefined;
  if (!block || typeof block.text !== 'string') throw new Error('reply has no text content block');
  return block.text;
}

async function callModel(messages, fetchImpl = fetch) {
  const { url, init } = buildRequest(messages);
  const res = await fetchImpl(url, init);
  if (!res.ok) throw new Error(`Upstream ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return extractText(await res.json());
}

function parseInsight(raw) {
  const m = String(raw).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no JSON object in reply');
  return JSON.parse(m[0]);
}

// Returns { insight } or { error }. ask(messages) -> Promise<string>.
async function generateForTab(tab, digest, ask, reserved = []) {
  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Tab id: ${tab}\nDigest:\n${JSON.stringify(digest)}` },
  ];
  let problem = '';
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (problem) messages.push({ role: 'user', content: `That reply was rejected: ${problem} Reply again with corrected JSON only.` });
    const raw = await ask(messages);
    messages.push({ role: 'assistant', content: raw });
    try {
      const p = parseInsight(raw);
      const insight = { tab, summary: String(p.summary || '').trim(), trend: String(p.trend || '').trim(), action: String(p.action || '').trim(), sources: Array.isArray(p.sources) ? p.sources : [] };
      const ids = digest.charts.map((c) => c.id);
      if (!insight.summary || !insight.trend || !insight.action) { problem = 'summary, trend and action must all be non-empty.'; continue; }
      if (insight.sources.length < 2 || insight.sources.some((s) => !ids.includes(s))) { problem = `sources must list at least 2 chart ids from: ${ids.join(', ')}.`; continue; }
      const check = checkInsight(insight, digest);
      if (!check.ok) { problem = `these numbers are not in the digest: ${check.offenders.join(', ')}. Use only digest numbers.`; continue; }
      const hits = reservedHits(insight, reserved);
      if (hits.length) { problem = `avoid these figures entirely: ${hits.join(', ')}.`; continue; }
      return { insight };
    } catch (e) {
      problem = `could not parse JSON (${e.message}).`;
    }
  }
  return { error: `still failing after ${MAX_RETRIES} retries: ${problem}` };
}

async function main() {
  const argv = process.argv.slice(2);
  const ti = argv.indexOf('--tab');
  const tabs = ti >= 0 ? [argv[ti + 1]] : TAB_IDS;
  for (const t of tabs) if (!TAB_IDS.includes(t)) throw new Error(`Unknown tab ${t}`);
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const model = buildModel();
  const ctx = { model, state: { role: 'sales', selectedFanId: null, segment: createSegmentState() } };
  const reserved = reservedList();
  const existing = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')).insights : [];
  const byTab = new Map(existing.map((i) => [i.tab, i]));
  let failed = 0;
  for (const tab of tabs) {
    const r = await generateForTab(tab, buildDigest(tab, ctx), callModel, reserved);
    if (r.insight) { byTab.set(tab, r.insight); console.log(`ok   ${tab}`); } else { failed++; console.error(`FAIL ${tab}: ${r.error}`); }
  }
  const insights = TAB_IDS.filter((t) => byTab.has(t)).map((t) => byTab.get(t));
  fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), model: process.env.MODEL || DEFAULT_MODEL, insights }, null, 2) + '\n');
  if (failed) process.exit(1);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { generateForTab, buildRequest, extractText, callModel, SYSTEM };
