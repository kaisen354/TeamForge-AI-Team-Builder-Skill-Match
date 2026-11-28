import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RUBRIC,
  byTrack,
  can,
  checkScores,
  leaderboard,
  phaseOf,
  rubricSchema,
  submissionChecklist,
  weightedScore,
  type Criterion,
  type ScoreRow,
  type SubmissionRow,
} from './hackathon.js';

const dates = { starts_at: '2026-12-01T10:00:00Z', submission_deadline: '2026-12-03T10:00:00Z', results_published_at: null };

test('phaseOf follows the dates, and published results win over everything', () => {
  assert.equal(phaseOf(dates, new Date('2026-11-30T00:00:00Z')), 'upcoming');
  assert.equal(phaseOf(dates, new Date('2026-12-01T10:00:00Z')), 'open');
  assert.equal(phaseOf(dates, new Date('2026-12-03T09:59:59Z')), 'open');
  assert.equal(phaseOf(dates, new Date('2026-12-03T10:00:00Z')), 'judging');
  assert.equal(phaseOf({ ...dates, results_published_at: '2026-12-04T00:00:00Z' }, new Date('2026-11-30T00:00:00Z')), 'results');
});

test('can: each phase allows the right actions', () => {
  assert.deepEqual(
    (['upcoming', 'open', 'judging', 'results'] as const).map((p) => [can.register(p), can.submit(p), can.score(p), can.publish(p)]),
    [
      [true, false, false, false],
      [true, true, false, false],
      [false, false, true, true],
      [false, false, false, false],
    ],
  );
});

test('rubricSchema accepts the default and rejects bad rubrics', () => {
  assert.ok(rubricSchema.safeParse(DEFAULT_RUBRIC).success);
  assert.equal(rubricSchema.safeParse([]).success, false);
  assert.equal(rubricSchema.safeParse([{ key: 'Impact!', label: 'Impact', weight: 1 }]).success, false);
  assert.equal(rubricSchema.safeParse([{ key: 'impact', label: 'Impact', weight: 0 }]).success, false);
  assert.equal(
    rubricSchema.safeParse([
      { key: 'impact', label: 'Impact', weight: 1 },
      { key: 'impact', label: 'Impact again', weight: 1 },
    ]).success,
    false,
  );
  const nine = Array.from({ length: 9 }, (_, i) => ({ key: `c${i}x`, label: `Crit ${i}`, weight: 1 }));
  assert.equal(rubricSchema.safeParse(nine).success, false);
});

const rubric: Criterion[] = [
  { key: 'impact', label: 'Impact', weight: 3 },
  { key: 'design', label: 'Design', weight: 1 },
];

test('checkScores needs every criterion as a whole number 1–10 and nothing extra', () => {
  assert.deepEqual(checkScores(rubric, { impact: 8, design: 4 }), { ok: true, scores: { impact: 8, design: 4 } });
  assert.match((checkScores(rubric, { impact: 8 }) as { error: string }).error, /Design/);
  assert.match((checkScores(rubric, { impact: 8, design: 4, vibes: 10 }) as { error: string }).error, /vibes/);
  assert.equal(checkScores(rubric, { impact: 0, design: 4 }).ok, false);
  assert.equal(checkScores(rubric, { impact: 11, design: 4 }).ok, false);
  assert.equal(checkScores(rubric, { impact: 7.5, design: 4 }).ok, false);
  assert.equal(checkScores(rubric, { impact: '8', design: 4 }).ok, false);
});

test('weightedScore uses the weights and skips missing criteria', () => {
  assert.equal(weightedScore(rubric, { impact: 8, design: 4 }), 7); // (24 + 4) / 4
  assert.equal(weightedScore(rubric, { impact: 6 }), 6);
  assert.equal(weightedScore(rubric, {}), 0);
});

const sub = (id: string, minute: number, track: string | null = null): SubmissionRow => ({
  id,
  team_id: `team-${id}`,
  title: `Project ${id}`,
  track,
  submitted_at: `2026-12-02T10:${String(minute).padStart(2, '0')}:00Z`,
});
const score = (submission_id: string, judge_id: string, impact: number, design = impact): ScoreRow => ({ submission_id, judge_id, scores: { impact, design } });

test('leaderboard ranks by mean score, shares ranks on ties, leaves unscored last', () => {
  const subs = [sub('a', 1), sub('b', 2), sub('c', 3), sub('d', 4)];
  const rows = [score('a', 'j1', 6), score('b', 'j1', 9), score('c', 'j1', 6)];
  const board = leaderboard(rubric, subs, rows);
  assert.deepEqual(
    board.map((e) => [e.submissionId, e.rank]),
    [
      ['b', 1],
      ['a', 2],
      ['c', 2],
      ['d', 0],
    ],
  );
  assert.equal(board[3].judges, 0);
});

test('leaderboard: among equal scores, more judges first, then earlier submission', () => {
  const subs = [sub('late', 9), sub('early', 1), sub('many', 5)];
  const rows = [score('late', 'j1', 7), score('early', 'j1', 7), score('many', 'j1', 7), score('many', 'j2', 7)];
  assert.deepEqual(
    leaderboard(rubric, subs, rows).map((e) => e.submissionId),
    ['many', 'early', 'late'],
  );
});

test('leaderboard evens out a lenient judge who scored enough entries', () => {
  // j1 is generous (+3 on everything), j2 is normal. Each team was seen by one judge only.
  const subs = [sub('a', 1), sub('b', 2), sub('c', 3), sub('d', 4), sub('e', 5), sub('f', 6)];
  const rows = [score('a', 'j1', 9), score('b', 'j1', 8), score('c', 'j1', 7), score('d', 'j2', 7), score('e', 'j2', 6), score('f', 'j2', 4)];
  const board = leaderboard(rubric, subs, rows);
  const get = (id: string) => board.find((e) => e.submissionId === id)!;
  assert.equal(get('a').rawScore, 9);
  // overall mean 41/6, j1 mean 8, j2 mean 17/3: both move to the shared mean
  assert.ok(get('a').score < get('a').rawScore);
  assert.ok(get('d').score > get('d').rawScore);
  // raw, c (7) beats e (6); evened out, e (6 - 17/3 + 41/6 = 7.17) beats c (7 - 8 + 41/6 = 5.83)
  assert.ok(get('c').rawScore > get('e').rawScore);
  assert.equal(get('c').score, 5.83);
  assert.equal(get('e').score, 7.17);
  assert.ok(get('e').rank < get('c').rank);
  // the strict judge's best (raw 7) now leads the lenient judge's best (raw 9): 8.17 vs 7.83
  assert.equal(board[0].submissionId, 'd');
  assert.equal(get('a').score, 7.83);
});

test('leaderboard does not calibrate a judge with too few scores, and clamps to 1–10', () => {
  const subs = [sub('a', 1), sub('b', 2)];
  const rows = [score('a', 'j1', 10), score('b', 'j2', 2)];
  const board = leaderboard(rubric, subs, rows);
  assert.deepEqual(
    board.map((e) => [e.score, e.rawScore]),
    [
      [10, 10],
      [2, 2],
    ],
  );
  const many = [sub('a', 1), sub('b', 2), sub('c', 3), sub('d', 4)];
  const lenient = [score('a', 'j1', 10), score('b', 'j1', 10), score('c', 'j1', 10), score('d', 'j2', 1), score('d', 'j3', 1)];
  for (const e of leaderboard(rubric, many, lenient)) {
    assert.ok(e.score >= 1 && e.score <= 10);
  }
});

test('leaderboard ignores scores for unknown submissions and averages criteria', () => {
  const board = leaderboard(rubric, [sub('a', 1)], [score('a', 'j1', 8, 4), score('a', 'j2', 6, 2), score('ghost', 'j1', 10)]);
  assert.equal(board.length, 1);
  assert.equal(board[0].judges, 2);
  assert.deepEqual(board[0].criteria, { impact: 7, design: 3 });
});

test('byTrack ranks within each track and skips unscored or trackless entries', () => {
  const subs = [sub('a', 1, 'Health'), sub('b', 2, 'Fintech'), sub('c', 3, 'Health'), sub('d', 4, 'Health'), sub('e', 5, null)];
  const rows = [score('a', 'j1', 9), score('b', 'j1', 8), score('c', 'j1', 7), score('e', 'j1', 10)];
  const tracks = byTrack(leaderboard(rubric, subs, rows));
  assert.deepEqual(Object.keys(tracks).sort(), ['Fintech', 'Health']);
  assert.deepEqual(
    tracks.Health.map((e) => [e.submissionId, e.rank]),
    [
      ['a', 1],
      ['c', 2],
    ],
  );
  assert.equal(tracks.Fintech[0].rank, 1);
});

test('submissionChecklist flags what a team should fix', () => {
  const short = submissionChecklist({ summary: 'A small app', repo_url: null, demo_url: 'https://x.dev' }, ['Health']);
  assert.deepEqual(
    short.map((c) => [c.id, c.ok]),
    [
      ['summary', false],
      ['repo', false],
      ['demo', true],
      ['track', false],
    ],
  );
  assert.match(short[0].text, /3 words/);
  const long = submissionChecklist({ summary: 'word '.repeat(40), repo_url: 'https://github.com/x', demo_url: null, track: 'Health' }, ['Health']);
  assert.deepEqual(
    long.map((c) => c.ok),
    [true, true, false, true],
  );
  assert.equal(submissionChecklist({ summary: '' }, []).length, 3);
});
