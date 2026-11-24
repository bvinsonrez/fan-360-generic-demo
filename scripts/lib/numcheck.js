// Build-time only (kept out of src/ so it is never bundled into the page: it uses regex lookbehind).
// Number check for generated insights: every number in the text must appear in the digest,
// or match one at the precision the text writes it ("38%" matches 38.4).
const UNIT = { K: 1e3, M: 1e6, B: 1e9 };
const TOKEN = /(?<![A-Za-z0-9.])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%|\s?percent\b|[KMB]\b|x\b)?/g;

function tokens(text) {
  const out = [];
  for (const m of String(text).matchAll(TOKEN)) {
    const decimals = m[2] ? m[2].length - 1 : 0;
    const suffix = (m[3] || '').trim();
    const mult = UNIT[suffix] || 1;
    const value = parseFloat(m[1].replace(/,/g, '') + (m[2] || '')) * mult;
    out.push({ value, tol: 0.5 * Math.pow(10, -decimals) * mult, pct: suffix === '%' || suffix === 'percent' });
  }
  return out;
}

const numbersIn = (text) => tokens(text).map((t) => Math.round(t.value * 1e6) / 1e6);

function digestNumbers(d) {
  const nums = [];
  const addText = (s) => { for (const t of tokens(s)) nums.push(t.value); };
  addText(d.title);
  for (const f of [...d.facts, ...d.derived]) { addText(f.label); addText(f.value); }
  for (const c of d.charts) {
    addText(c.title); c.labels.forEach(addText);
    for (const s of c.series) { addText(s.name); for (const v of s.data) if (typeof v === 'number') nums.push(v); }
  }
  return nums;
}

function checkInsight(insight, digest) {
  const have = digestNumbers(digest);
  const offenders = [];
  for (const field of [insight.summary, insight.trend, insight.action]) {
    for (const t of tokens(field)) {
      const hit = have.some((v) => Math.abs(v - t.value) <= t.tol + 1e-9 || (t.pct && Math.abs(v * 100 - t.value) <= t.tol + 1e-9));
      if (!hit) offenders.push(Math.round(t.value * 1e6) / 1e6);
    }
  }
  return { ok: offenders.length === 0, offenders };
}

module.exports = { numbersIn, checkInsight };
