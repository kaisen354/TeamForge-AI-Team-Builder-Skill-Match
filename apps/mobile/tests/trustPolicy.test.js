import assert from 'node:assert/strict';
import test from 'node:test';
import { beginTrust, demoPolicy, evaluate, isFresh, standardPolicy } from '../src/auth/trustPolicy.js';

for (const [elapsed, state] of [[9_999, 'UNLOCKED'], [10_000, 'WARNING'], [19_999, 'WARNING'], [20_000, 'LOCKED']]) {
  test(`demo idle window is ${state} after ${elapsed} ms`, () => {
    assert.equal(evaluate(beginTrust(10), elapsed + 10, demoPolicy).state, state);
  });
}

test('continuous activity cannot extend the absolute cap', () => {
  const trust = { ...beginTrust(0), lastActivityAt: standardPolicy.absoluteMs - 1 };
  assert.equal(evaluate(trust, standardPolicy.absoluteMs - 1, standardPolicy).state, 'WARNING');
  assert.equal(evaluate(trust, standardPolicy.absoluteMs, standardPolicy).state, 'LOCKED');
});

test('resume uses elapsed background time and denies a backwards clock', () => {
  const trust = { ...beginTrust(1000), observedAt: 2000, backgroundedAt: 2000 };
  assert.equal(evaluate(trust, 7000, standardPolicy).state, 'UNLOCKED');
  assert.equal(evaluate(trust, 42_000, standardPolicy).state, 'LOCKED');
  assert.equal(evaluate(trust, 1999, standardPolicy).state, 'LOCKED');
});

test('review and step-up freshness have strict deadline edges', () => {
  for (const limit of [standardPolicy.reviewMs, standardPolicy.stepUpMs]) {
    assert.equal(isFresh(1000, 999, limit), false);
    assert.equal(isFresh(1000, 1000 + limit - 1, limit), true);
    assert.equal(isFresh(1000, 1000 + limit, limit), false);
  }
});
