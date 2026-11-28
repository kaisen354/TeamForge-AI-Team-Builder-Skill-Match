import assert from 'node:assert/strict';
import { test } from 'node:test';

// The graphs import the Supabase client, which reads env at load time. Placeholders are enough:
// these tests only inspect how the graphs are wired and never call the database or an LLM.
process.env.SUPABASE_URL ??= 'http://localhost:54321';
process.env.SUPABASE_ANON_KEY ??= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test';
process.env.LLM_PROVIDER ??= 'none';
const { conciergeGraph } = await import('./graph.js');
const { followUpGraph } = await import('./followup.js');

const edgesOf = async (g: { getGraphAsync: typeof conciergeGraph.getGraphAsync }) =>
  (await g.getGraphAsync()).edges.map((e) => `${e.source}->${e.target}${e.conditional ? '?' : ''}`).sort();

test('concierge graph runs its steps in a fixed order', async () => {
  assert.deepEqual(await edgesOf(conciergeGraph), [
    '__start__->validate', 'compose->propose', 'guard->planner', 'planner->retrieve', 'propose->__end__', 'retrieve->score', 'score->compose', 'validate->guard',
  ]);
});

test('follow-up graph stops at END whenever a check skips', async () => {
  assert.deepEqual(await edgesOf(followUpGraph), [
    '__start__->findOrigin', 'checkLimits->__end__?', 'checkLimits->pickNext?', 'draft->propose', 'findOrigin->__end__?', 'findOrigin->checkLimits?',
    'pickNext->__end__?', 'pickNext->draft?', 'propose->__end__',
  ]);
});
