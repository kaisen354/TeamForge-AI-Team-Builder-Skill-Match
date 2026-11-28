// Pure rules for hackathons: phases, rubric, score checks and the leaderboard.
// No database here, so every rule is unit tested (hackathon.test.ts).
import { z } from 'zod';

export type Phase = 'upcoming' | 'open' | 'judging' | 'results';

export type Criterion = { key: string; label: string; weight: number };

/** Used when the organizer does not set a rubric. Weights are relative, not percentages. */
export const DEFAULT_RUBRIC: Criterion[] = [
  { key: 'impact', label: 'Impact', weight: 3 },
  { key: 'technical', label: 'Technical depth', weight: 3 },
  { key: 'design', label: 'Design and UX', weight: 2 },
  { key: 'presentation', label: 'Demo and pitch', weight: 2 },
];

export const SCORE_MIN = 1;
export const SCORE_MAX = 10;

export const rubricSchema = z
  .array(
    z.object({
      key: z.string().trim().regex(/^[a-z][a-z0-9_]{1,23}$/, 'Criterion keys are short lowercase words, e.g. "impact"'),
      label: z.string().trim().min(2).max(40),
      weight: z.number().int().min(1).max(10),
    }),
  )
  .min(1, 'Add at least one judging criterion')
  .max(8, 'Keep the rubric to 8 criteria or fewer')
  .refine((list) => new Set(list.map((c) => c.key)).size === list.length, 'Each criterion needs its own key');

type Dates = { starts_at: string; submission_deadline: string; results_published_at: string | null };

/** Where an event is right now. Results only show once the organizer publishes them. */
export function phaseOf(h: Dates, now: Date = new Date()): Phase {
  if (h.results_published_at) return 'results';
  const t = now.getTime();
  if (t < Date.parse(h.starts_at)) return 'upcoming';
  if (t < Date.parse(h.submission_deadline)) return 'open';
  return 'judging';
}

/** What each phase lets people do, in one place so the API and the screens agree. */
export const can = {
  register: (p: Phase) => p === 'upcoming' || p === 'open',
  submit: (p: Phase) => p === 'open',
  score: (p: Phase) => p === 'judging',
  publish: (p: Phase) => p === 'judging',
};

/**
 * Checks one judge's scores against the rubric: every criterion, whole numbers 1–10,
 * nothing extra. Returns the clean map or the first problem in plain words.
 */
export function checkScores(rubric: Criterion[], input: Record<string, unknown>): { ok: true; scores: Record<string, number> } | { ok: false; error: string } {
  const keys = new Set(rubric.map((c) => c.key));
  const extra = Object.keys(input).find((k) => !keys.has(k));
  if (extra) return { ok: false, error: `"${extra}" is not part of this rubric` };
  const scores: Record<string, number> = {};
  for (const c of rubric) {
    const v = input[c.key];
    if (v === undefined || v === null) return { ok: false, error: `Score "${c.label}" before saving` };
    if (typeof v !== 'number' || !Number.isInteger(v) || v < SCORE_MIN || v > SCORE_MAX) {
      return { ok: false, error: `"${c.label}" must be a whole number from ${SCORE_MIN} to ${SCORE_MAX}` };
    }
    scores[c.key] = v;
  }
  return { ok: true, scores };
}

/** One judge's scores as a single number on the 1–10 scale, using the rubric weights. */
export function weightedScore(rubric: Criterion[], scores: Record<string, number>): number {
  let sum = 0;
  let weights = 0;
  for (const c of rubric) {
    const v = scores[c.key];
    if (typeof v !== 'number') continue;
    sum += v * c.weight;
    weights += c.weight;
  }
  return weights ? sum / weights : 0;
}

export type ScoreRow = { submission_id: string; judge_id: string; scores: Record<string, number> };
export type SubmissionRow = { id: string; team_id: string; title: string; track: string | null; submitted_at: string };

export type LeaderboardEntry = {
  rank: number;
  submissionId: string;
  teamId: string;
  title: string;
  track: string | null;
  /** What the ranking uses: mean of each judge's score after removing that judge's leniency */
  score: number;
  /** Plain mean of the judges' weighted scores, shown next to it */
  rawScore: number;
  judges: number;
  /** Mean per criterion across judges, for the "why" under each team */
  criteria: Record<string, number>;
};

/** A judge needs this many scored submissions before their leniency is corrected. */
export const MIN_SCORES_TO_CALIBRATE = 3;

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Ranks submissions.
 *
 * 1. Each judge's scores become one weighted number per submission (weightedScore).
 * 2. Lenient and strict judges are evened out: a judge who scored at least
 *    MIN_SCORES_TO_CALIBRATE submissions has their average moved to the average of all
 *    judges, so one generous judge can't lift only the teams they happened to see.
 * 3. A submission's score is the mean of its judges' (adjusted) numbers.
 * 4. Equal scores share a rank (1, 1, 3). Order among them: more judges first, then whoever
 *    submitted earlier. Submissions nobody scored come last, unranked (rank 0).
 */
export function leaderboard(rubric: Criterion[], submissions: SubmissionRow[], rows: ScoreRow[]): LeaderboardEntry[] {
  const known = new Set(submissions.map((s) => s.id));
  const valid = rows.filter((r) => known.has(r.submission_id));
  const weighted = valid.map((r) => ({ ...r, value: weightedScore(rubric, r.scores) }));

  const overall = weighted.length ? weighted.reduce((a, r) => a + r.value, 0) / weighted.length : 0;
  const offset = new Map<string, number>();
  for (const judge of new Set(weighted.map((r) => r.judge_id))) {
    const mine = weighted.filter((r) => r.judge_id === judge);
    if (mine.length < MIN_SCORES_TO_CALIBRATE) continue;
    offset.set(judge, overall - mine.reduce((a, r) => a + r.value, 0) / mine.length);
  }

  const entries = submissions.map((s) => {
    const mine = weighted.filter((r) => r.submission_id === s.id);
    const criteria: Record<string, number> = {};
    for (const c of rubric) {
      const vals = mine.map((r) => r.scores[c.key]).filter((v): v is number => typeof v === 'number');
      if (vals.length) criteria[c.key] = round(vals.reduce((a, v) => a + v, 0) / vals.length);
    }
    const adjusted = mine.map((r) => Math.min(SCORE_MAX, Math.max(SCORE_MIN, r.value + (offset.get(r.judge_id) ?? 0))));
    return {
      rank: 0,
      submissionId: s.id,
      teamId: s.team_id,
      title: s.title,
      track: s.track,
      score: mine.length ? round(adjusted.reduce((a, v) => a + v, 0) / mine.length) : 0,
      rawScore: mine.length ? round(mine.reduce((a, r) => a + r.value, 0) / mine.length) : 0,
      judges: mine.length,
      criteria,
      submittedAt: Date.parse(s.submitted_at),
    };
  });

  entries.sort((a, b) => {
    if (!a.judges !== !b.judges) return a.judges ? -1 : 1;
    return b.score - a.score || b.judges - a.judges || a.submittedAt - b.submittedAt;
  });

  let previous: number | null = null;
  let previousRank = 0;
  entries.forEach((e, i) => {
    if (!e.judges) return;
    e.rank = e.score === previous ? previousRank : i + 1;
    previous = e.score;
    previousRank = e.rank;
  });
  return entries.map(({ submittedAt: _drop, ...e }) => e);
}

/** Winners per track (rank within the track), using the overall order. */
export function byTrack(entries: LeaderboardEntry[]): Record<string, LeaderboardEntry[]> {
  const out: Record<string, LeaderboardEntry[]> = {};
  for (const e of entries) {
    if (!e.track || !e.judges) continue;
    const list = (out[e.track] ??= []);
    const last = list.at(-1);
    list.push({ ...e, rank: last && last.score === e.score ? last.rank : list.length + 1 });
  }
  return out;
}

export type Check = { id: string; ok: boolean; text: string };

/** What a team should fix before the deadline. Judges see the same list next to the entry. */
export function submissionChecklist(s: { title?: string | null; summary?: string | null; repo_url?: string | null; demo_url?: string | null; track?: string | null }, tracks: string[]): Check[] {
  const words = (s.summary ?? '').trim().split(/\s+/).filter(Boolean).length;
  const list: Check[] = [
    { id: 'summary', ok: words >= 40, text: words >= 40 ? 'Summary explains the project' : `Summary is short (${words} words, aim for 40+)` },
    { id: 'repo', ok: !!s.repo_url, text: s.repo_url ? 'Code link added' : 'Add a link to the code' },
    { id: 'demo', ok: !!s.demo_url, text: s.demo_url ? 'Demo link added' : 'Add a demo video or live link' },
  ];
  if (tracks.length) list.push({ id: 'track', ok: !!s.track && tracks.includes(s.track), text: s.track ? `Track: ${s.track}` : 'Pick a track' });
  return list;
}
