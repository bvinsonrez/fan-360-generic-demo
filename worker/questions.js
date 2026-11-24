#!/usr/bin/env node
// Prints recent chat_log rows from D1. Usage: npm run questions [-- --limit 50] [-- --local]
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function formatTable(rows) {
  if (!rows.length) return 'No questions logged.';
  const cols = ['ts', 'tab', 'error', 'question', 'answer'];
  const cut = (v, n) => { const s = String(v == null ? '' : v).replace(/\s+/g, ' '); return s.length > n ? `${s.slice(0, n - 3)}...` : s; };
  const width = { ts: 20, tab: 10, error: 5, question: 60, answer: 80 };
  const line = (r) => cols.map((c) => cut(r[c], width[c]).padEnd(width[c])).join('  ').trimEnd();
  return [line(Object.fromEntries(cols.map((c) => [c, c]))), ...rows.map(line)].join('\n');
}

function main() {
  const argv = process.argv.slice(2);
  const li = argv.indexOf('--limit');
  const limit = li >= 0 ? Math.max(1, parseInt(argv[li + 1], 10) || 50) : 50;
  const where = argv.includes('--local') ? '--local' : '--remote';
  const sql = `SELECT ts, tab, question, answer, error FROM chat_log ORDER BY ts DESC LIMIT ${limit}`;
  const out = execFileSync('wrangler', ['d1', 'execute', 'fan360-ai', where, '--json', '--command', sql], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: 'utf8' });
  const parsed = JSON.parse(out);
  console.log(formatTable((Array.isArray(parsed) ? parsed[0] : parsed).results || []));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
