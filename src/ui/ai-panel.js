// Right-hand AI rail: static insight card, suggested questions, streamed chat. textContent only, never innerHTML,
// so model output cannot inject markup. Failures show one short message and leave the card intact.
const { streamChat, analyze, AiUnavailable } = require('../ai/client');

const UNAVAILABLE = 'AI assistant unavailable right now';
const MAX_QUESTION = 500;
const MAX_HISTORY = 6;
const MAX_TURN_CHARS = 1500; // the proxy rejects any history turn longer than this

function node(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function createPanel(root, opts) {
  const { proxyUrl, insights = [], suggested = {}, fetchImpl } = opts;
  const insightByTab = new Map(insights.map((i) => [i.tab, i]));
  let state = null; // { tab, digest, turns }
  let gen = 0; // bumped on every tab change; stale streams check it before touching the DOM
  let controller = null;
  let analyzeCtl = null;
  let busy = false;
  let analyzing = false;

  root.textContent = '';
  const header = node('div', 'ai-header');
  header.appendChild(node('h2', 'ai-title', 'AI assistant'));
  const toggle = node('button', 'ai-toggle', 'Hide');
  toggle.setAttribute('type', 'button');
  toggle.setAttribute('aria-expanded', 'true');
  header.appendChild(toggle);
  root.appendChild(header);

  const body = node('div', 'ai-body');
  const cardBox = node('div', 'ai-card-box');
  const analyzeBox = node('div', 'ai-analyze-box');
  const suggestBox = node('div', 'ai-suggest-box');
  const thread = node('div', 'ai-thread');
  thread.setAttribute('aria-live', 'polite');
  const form = node('form', 'ai-form');
  const input = node('input', 'ai-input');
  input.setAttribute('type', 'text');
  input.setAttribute('aria-label', 'Ask a question about this tab');
  input.setAttribute('placeholder', 'Ask about this tab');
  const send = node('button', 'ai-send', 'Ask');
  send.setAttribute('type', 'submit');
  form.appendChild(input);
  form.appendChild(send);
  const note = node('p', 'ai-note', '');
  const footer = node('p', 'ai-footer', 'AI-generated from synthetic data. Questions are logged to improve this demo.');
  for (const n of [cardBox, analyzeBox, suggestBox, thread, form, note, footer]) body.appendChild(n);
  root.appendChild(body);

  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Hide' : 'Show';
    if (open) body.removeAttribute('hidden'); else body.setAttribute('hidden', '');
  });

  function renderCard(tab) {
    cardBox.textContent = '';
    const ins = insightByTab.get(tab);
    if (!ins) return;
    const card = node('section', 'ai-card');
    card.appendChild(node('p', 'ai-label', 'AI-generated from synthetic data'));
    for (const [h, text] of [['Summary', ins.summary], ['Trend', ins.trend], ['Action', ins.action]]) {
      card.appendChild(node('h3', 'ai-h', h));
      card.appendChild(node('p', 'ai-p', text));
    }
    cardBox.appendChild(card);
  }

  function renderLive(result) {
    cardBox.textContent = '';
    const card = node('section', 'ai-card ai-live');
    card.appendChild(node('p', 'ai-label', 'Generated live for this segment'));
    card.appendChild(node('h3', 'ai-h', 'Summary'));
    card.appendChild(node('p', 'ai-p', result.summary));
    card.appendChild(node('h3', 'ai-h', 'Action'));
    card.appendChild(node('p', 'ai-p', result.action));
    cardBox.appendChild(card);
  }

  // Tab 6 only: one live call on the current segment digest. A failure leaves the static card in place.
  async function analyzeNow() {
    if (!state || state.tab !== 'segments' || analyzing) return;
    analyzing = true;
    note.textContent = '';
    const myGen = gen;
    const ctl = new AbortController();
    analyzeCtl = ctl;
    try {
      const result = await analyze({ url: proxyUrl, digest: state.digest, signal: ctl.signal, fetchImpl });
      if (myGen !== gen) return;
      renderLive(result);
    } catch (e) {
      if (myGen !== gen) return;
      note.textContent = UNAVAILABLE;
    } finally {
      if (myGen === gen) analyzing = false;
    }
  }

  function renderAnalyze(tab) {
    analyzeBox.textContent = '';
    if (tab !== 'segments') return;
    const b = node('button', 'ai-analyze', 'Analyze this segment');
    b.setAttribute('type', 'button');
    b.addEventListener('click', () => analyzeNow());
    analyzeBox.appendChild(b);
  }

  function renderSuggested(tab) {
    suggestBox.textContent = '';
    for (const q of suggested[tab] || []) {
      const b = node('button', 'ai-suggest', q);
      b.setAttribute('type', 'button');
      b.addEventListener('click', () => ask(q));
      suggestBox.appendChild(b);
    }
  }

  const scroll = () => { thread.scrollTop = thread.scrollHeight; };

  async function ask(raw) {
    const question = String(raw || '').trim();
    if (!question || !state || busy) return;
    if (question.length > MAX_QUESTION) { note.textContent = `Questions are limited to ${MAX_QUESTION} characters.`; return; }
    note.textContent = '';
    input.value = '';
    busy = true;
    const myGen = gen;
    const st = state;
    const history = st.turns.slice(-MAX_HISTORY);
    const ctl = new AbortController();
    controller = ctl;
    thread.appendChild(node('div', 'ai-msg ai-user', question));
    const bubble = node('div', 'ai-msg ai-assistant', '');
    thread.appendChild(bubble);
    scroll();
    let answer = '';
    try {
      for await (const t of streamChat({ url: proxyUrl, tab: st.tab, digest: st.digest, history, question, signal: ctl.signal, fetchImpl })) {
        if (myGen !== gen) return;
        answer += t;
        bubble.textContent = answer;
        scroll();
      }
      if (myGen !== gen) return;
      if (!answer) throw new AiUnavailable('empty answer');
      st.turns.push({ role: 'user', content: question }, { role: 'assistant', content: answer.slice(0, MAX_TURN_CHARS) });
    } catch (e) {
      if (myGen !== gen) return;
      bubble.className = 'ai-msg ai-error';
      bubble.textContent = UNAVAILABLE;
    } finally {
      if (myGen === gen) busy = false;
    }
  }

  form.addEventListener('submit', (e) => {
    if (e && e.preventDefault) e.preventDefault();
    return ask(input.value);
  });

  function update(tabId, digest) {
    if (controller) controller.abort();
    if (analyzeCtl) analyzeCtl.abort();
    gen += 1;
    busy = false;
    analyzing = false;
    state = { tab: tabId, digest, turns: [] };
    thread.textContent = '';
    note.textContent = '';
    input.value = '';
    renderCard(tabId);
    renderAnalyze(tabId);
    renderSuggested(tabId);
  }

  return { update };
}

module.exports = { createPanel, UNAVAILABLE };
