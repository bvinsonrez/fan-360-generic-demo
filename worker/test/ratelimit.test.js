import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeD1 } from './fake-d1.js';
import { createLimiter } from '../src/ratelimit.js';
import { LIMITS } from '../src/limits.js';

const T0 = Date.UTC(2026, 10, 24, 12, 0, 0);
const setup = () => { const clock = { t: T0 }; return { clock, lim: createLimiter(createFakeD1(), () => clock.t) }; };

test('limits match the plan', () => {
  assert.equal(LIMITS.question, 500);
  assert.equal(LIMITS.digestBytes, 6000);
  assert.equal(LIMITS.historyTurns, 6);
  assert.equal(LIMITS.turnChars, 1500);
  assert.equal(LIMITS.maxTokens, 400);
  assert.equal(LIMITS.chatPerWindow, 20);
  assert.equal(LIMITS.analyzePerWindow, 5);
  assert.equal(LIMITS.windowMs, 10 * 60 * 1000);
  assert.equal(LIMITS.dailyCeiling, 400);
});

test('21st chat request in a window is refused', async () => {
  const { lim } = setup();
  for (let i = 1; i <= 20; i++) assert.equal(await lim.checkIp('h1', 'chat'), true, `req ${i}`);
  assert.equal(await lim.checkIp('h1', 'chat'), false);
  assert.equal(await lim.checkIp('h2', 'chat'), true, 'other ip unaffected');
});

test('window resets after 10 minutes', async () => {
  const { lim, clock } = setup();
  for (let i = 0; i < 20; i++) await lim.checkIp('h1', 'chat');
  assert.equal(await lim.checkIp('h1', 'chat'), false);
  clock.t += 10 * 60 * 1000 - 1;
  assert.equal(await lim.checkIp('h1', 'chat'), false);
  clock.t += 1;
  assert.equal(await lim.checkIp('h1', 'chat'), true);
});

test('401st request in a UTC day trips checkDaily and the day rolls over', async () => {
  const { lim, clock } = setup();
  for (let i = 1; i <= 400; i++) assert.equal(await lim.checkDaily(), true, `req ${i}`);
  assert.equal(await lim.checkDaily(), false);
  clock.t = Date.UTC(2026, 10, 25, 0, 0, 1);
  assert.equal(await lim.checkDaily(), true);
});

test('/analyze limit is independent of chat and stricter', async () => {
  const { lim } = setup();
  for (let i = 0; i < 5; i++) assert.equal(await lim.checkIp('h1', 'analyze'), true);
  assert.equal(await lim.checkIp('h1', 'analyze'), false);
  assert.equal(await lim.checkIp('h1', 'chat'), true);
  for (let i = 0; i < 19; i++) await lim.checkIp('h3', 'chat');
  assert.equal(await lim.checkIp('h3', 'analyze'), true);
});
