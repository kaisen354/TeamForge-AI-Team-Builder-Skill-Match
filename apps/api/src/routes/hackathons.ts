import { Router } from 'express';
import { z } from 'zod';
import {
  byTrack,
  can,
  checkScores,
  DEFAULT_RUBRIC,
  leaderboard,
  phaseOf,
  rubricSchema,
  submissionChecklist,
  type Criterion,
  type Phase,
  type ScoreRow,
} from '../lib/hackathon.js';
import { HttpError } from '../lib/http.js';
import { sendPush } from '../lib/push.js';
import { admin, check, must } from '../lib/supabase.js';

/**
 * Hackathons: organizer creates an event → teams register and submit before the deadline →
 * judges score against the rubric → organizer publishes the results.
 * Every write uses the service-role key after the checks below (the tables have no write policies).
 */
export const hackathonsRouter = Router();

type Hackathon = {
  id: string;
  organizer_id: string;
  title: string;
  tagline: string | null;
  description: string | null;
  starts_at: string;
  submission_deadline: string;
  max_team_size: number;
  tracks: string[];
  rubric: Criterion[];
  results_published_at: string | null;
  created_at: string;
};

const idParam = z.object({ id: z.uuid() });
const url = z.url({ protocol: /^https?$/ }).max(500);
const optionalUrl = z.union([url, z.literal('').transform(() => null)]).nullish();

async function loadHackathon(id: string): Promise<Hackathon & { phase: Phase }> {
  const { data } = await admin.from('hackathons').select('*').eq('id', id).maybeSingle();
  if (!data) throw new HttpError(404, 'Hackathon not found');
  return { ...(data as Hackathon), phase: phaseOf(data as Hackathon) };
}

async function judgeIds(hackathonId: string): Promise<string[]> {
  const { data } = await admin.from('hackathon_judges').select('user_id').eq('hackathon_id', hackathonId);
  return (data ?? []).map((j: any) => j.user_id);
}

async function teamMembers(teamIds: string[]): Promise<{ team_id: string; user_id: string }[]> {
  if (!teamIds.length) return [];
  const { data } = await admin.from('team_members').select('team_id, user_id').in('team_id', teamIds);
  return (data ?? []) as { team_id: string; user_id: string }[];
}

async function requireMember(teamId: string, userId: string) {
  const { data } = await admin.from('team_members').select('user_id').eq('team_id', teamId).eq('user_id', userId).maybeSingle();
  if (!data) throw new HttpError(403, 'You are not on that team');
}

function requireOrganizer(h: Hackathon, userId: string) {
  if (h.organizer_id !== userId) throw new HttpError(403, 'Only the organizer can do that');
}

async function teamNames(teamIds: string[]): Promise<Map<string, string>> {
  if (!teamIds.length) return new Map();
  const { data } = await admin.from('teams').select('id, name').in('id', teamIds);
  return new Map((data ?? []).map((t: any) => [t.id, t.name ?? 'Unnamed team']));
}

/** GET /hackathons — every event, newest deadline first, with my role in each. */
hackathonsRouter.get('/', async (_req, res) => {
  const userId = res.locals.userId;
  const [events, judging, mine] = await Promise.all([
    admin.from('hackathons').select('*').order('submission_deadline', { ascending: false }).limit(50),
    admin.from('hackathon_judges').select('hackathon_id').eq('user_id', userId),
    admin.from('team_members').select('team_id').eq('user_id', userId),
  ]);
  const list = (events.data ?? []) as Hackathon[];
  const ids = list.map((h) => h.id);
  const myTeams = (mine.data ?? []).map((m: any) => m.team_id);
  const [regs, subs] = ids.length
    ? await Promise.all([
        admin.from('hackathon_registrations').select('hackathon_id, team_id').in('hackathon_id', ids),
        admin.from('hackathon_submissions').select('hackathon_id').in('hackathon_id', ids),
      ])
    : [{ data: [] }, { data: [] }];
  const judgeOf = new Set((judging.data ?? []).map((j: any) => j.hackathon_id));
  const count = (rows: any[] | null, id: string) => (rows ?? []).filter((r) => r.hackathon_id === id).length;

  res.json({
    success: true,
    data: list.map((h) => ({
      id: h.id,
      title: h.title,
      tagline: h.tagline,
      startsAt: h.starts_at,
      submissionDeadline: h.submission_deadline,
      phase: phaseOf(h),
      teams: count(regs.data, h.id),
      submissions: count(subs.data, h.id),
      role:
        h.organizer_id === userId
          ? 'organizer'
          : judgeOf.has(h.id)
            ? 'judge'
            : (regs.data ?? []).some((r: any) => r.hackathon_id === h.id && myTeams.includes(r.team_id))
              ? 'participant'
              : null,
    })),
  });
});

const createSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    tagline: z.string().trim().max(200).optional(),
    description: z.string().trim().max(5000).optional(),
    startsAt: z.iso.datetime({ offset: true }),
    submissionDeadline: z.iso.datetime({ offset: true }),
    maxTeamSize: z.number().int().min(1).max(10).default(4),
    tracks: z.array(z.string().trim().min(2).max(40)).max(8).default([]),
    rubric: rubricSchema.optional(),
  })
  .refine((b) => Date.parse(b.submissionDeadline) > Date.parse(b.startsAt), { message: 'The deadline must be after the start', path: ['submissionDeadline'] });

/** POST /hackathons — the signed-in user becomes the organizer. */
hackathonsRouter.post('/', async (req, res) => {
  const b = createSchema.parse(req.body);
  const row = must(
    await admin
      .from('hackathons')
      .insert({
        organizer_id: res.locals.userId,
        title: b.title,
        tagline: b.tagline || null,
        description: b.description || null,
        starts_at: b.startsAt,
        submission_deadline: b.submissionDeadline,
        max_team_size: b.maxTeamSize,
        tracks: [...new Set(b.tracks)],
        rubric: b.rubric ?? DEFAULT_RUBRIC,
      })
      .select('id')
      .single(),
    'create hackathon',
  );
  res.status(201).json({ success: true, data: { id: row.id } });
});

/** GET /hackathons/:id — the event, its teams and judges, and what I can do next. */
hackathonsRouter.get('/:id', async (req, res) => {
  const { id } = idParam.parse(req.params);
  const userId = res.locals.userId;
  const h = await loadHackathon(id);

  const [regs, subs, judges, mine] = await Promise.all([
    admin.from('hackathon_registrations').select('team_id, track, registered_at').eq('hackathon_id', id).order('registered_at'),
    admin.from('hackathon_submissions').select('*').eq('hackathon_id', id),
    admin.from('hackathon_judges').select('user_id, users(full_name)').eq('hackathon_id', id),
    admin.from('team_members').select('team_id, teams(name)').eq('user_id', userId),
  ]);
  const registrations = (regs.data ?? []) as { team_id: string; track: string | null }[];
  const submissions = (subs.data ?? []) as any[];
  const names = await teamNames(registrations.map((r) => r.team_id));
  const myTeamIds = (mine.data ?? []).map((m: any) => m.team_id as string);
  const sizes = await teamMembers(myTeamIds);
  const judgeList = (judges.data ?? []).map((j: any) => ({ userId: j.user_id as string, name: (j.users?.full_name as string) ?? 'Judge' }));

  const myReg = registrations.find((r) => myTeamIds.includes(r.team_id)) ?? null;
  const mySub = myReg ? (submissions.find((s) => s.team_id === myReg.team_id) ?? null) : null;

  res.json({
    success: true,
    data: {
      id: h.id,
      title: h.title,
      tagline: h.tagline,
      description: h.description,
      startsAt: h.starts_at,
      submissionDeadline: h.submission_deadline,
      resultsPublishedAt: h.results_published_at,
      maxTeamSize: h.max_team_size,
      tracks: h.tracks,
      rubric: h.rubric,
      phase: h.phase,
      isOrganizer: h.organizer_id === userId,
      isJudge: judgeList.some((j) => j.userId === userId),
      judges: judgeList,
      teams: registrations.map((r) => ({
        teamId: r.team_id,
        name: names.get(r.team_id) ?? 'Unnamed team',
        track: r.track,
        submitted: submissions.some((s) => s.team_id === r.team_id),
      })),
      // Teams I could register, with a reason when one can't
      myTeams: (mine.data ?? []).map((m: any) => {
        const size = sizes.filter((s) => s.team_id === m.team_id).length;
        return { teamId: m.team_id, name: m.teams?.name ?? 'Unnamed team', size, tooBig: size > h.max_team_size };
      }),
      myRegistration: myReg && { teamId: myReg.team_id, name: names.get(myReg.team_id) ?? 'Unnamed team', track: myReg.track },
      mySubmission: mySub && {
        id: mySub.id,
        title: mySub.title,
        summary: mySub.summary,
        repoUrl: mySub.repo_url,
        demoUrl: mySub.demo_url,
        track: mySub.track,
        updatedAt: mySub.updated_at,
      },
      checklist: myReg ? submissionChecklist(mySub ?? { track: myReg.track }, h.tracks) : [],
    },
  });
});

/** GET /hackathons/:id/people?q= — organizer looks up someone to add as a judge. */
hackathonsRouter.get('/:id/people', async (req, res) => {
  const { id } = idParam.parse(req.params);
  const q = z.string().trim().min(2).max(60).parse(req.query.q);
  requireOrganizer(await loadHackathon(id), res.locals.userId);
  const { data } = await admin
    .from('users')
    .select('id, full_name, college')
    .ilike('full_name', `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`)
    .limit(8);
  res.json({ success: true, data: (data ?? []).map((u: any) => ({ userId: u.id, name: u.full_name, college: u.college })) });
});

/** Someone on a registered team can't judge that event, and a judge can't join a team in it. */
async function registeredMemberIds(hackathonId: string): Promise<Set<string>> {
  const { data } = await admin.from('hackathon_registrations').select('team_id').eq('hackathon_id', hackathonId);
  const members = await teamMembers((data ?? []).map((r: any) => r.team_id));
  return new Set(members.map((m) => m.user_id));
}

/** POST /hackathons/:id/judges { userId } */
hackathonsRouter.post('/:id/judges', async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { userId } = z.object({ userId: z.uuid() }).parse(req.body);
  const h = await loadHackathon(id);
  requireOrganizer(h, res.locals.userId);
  if (h.phase === 'results') throw new HttpError(409, 'Results are already out');
  if ((await registeredMemberIds(id)).has(userId)) throw new HttpError(409, 'That person is on a team in this hackathon, so they cannot judge it');
  check(await admin.from('hackathon_judges').upsert({ hackathon_id: id, user_id: userId }, { ignoreDuplicates: true }), 'add judge');
  if (userId !== res.locals.userId) await sendPush(userId, 'You are a judge', `You were added as a judge for ${h.title}`, { kind: 'hackathon_judge', path: `/events/${id}` });
  res.json({ success: true, data: null });
});

/** POST /hackathons/:id/judges/:userId/remove */
hackathonsRouter.post('/:id/judges/:userId/remove', async (req, res) => {
  const { id, userId } = z.object({ id: z.uuid(), userId: z.uuid() }).parse(req.params);
  const h = await loadHackathon(id);
  requireOrganizer(h, res.locals.userId);
  if (h.phase === 'results') throw new HttpError(409, 'Results are already out');
  const subs = await submissionIds(id);
  if (subs.length) check(await admin.from('hackathon_scores').delete().eq('judge_id', userId).in('submission_id', subs), 'remove judge scores');
  check(await admin.from('hackathon_judges').delete().eq('hackathon_id', id).eq('user_id', userId), 'remove judge');
  res.json({ success: true, data: null });
});

async function submissionIds(hackathonId: string): Promise<string[]> {
  const { data } = await admin.from('hackathon_submissions').select('id').eq('hackathon_id', hackathonId);
  return (data ?? []).map((s: any) => s.id);
}

/** POST /hackathons/:id/register { teamId, track? } */
hackathonsRouter.post('/:id/register', async (req, res) => {
  const { id } = idParam.parse(req.params);
  const b = z.object({ teamId: z.uuid(), track: z.string().trim().max(40).nullish() }).parse(req.body);
  const userId = res.locals.userId;
  const h = await loadHackathon(id);
  if (!can.register(h.phase)) throw new HttpError(409, 'Registration is closed');
  await requireMember(b.teamId, userId);
  if (h.tracks.length && b.track && !h.tracks.includes(b.track)) throw new HttpError(400, 'Pick one of the listed tracks');

  const members = await teamMembers([b.teamId]);
  if (members.length > h.max_team_size) throw new HttpError(409, `Teams can have at most ${h.max_team_size} people; yours has ${members.length}`);
  const judges = new Set([...(await judgeIds(id)), h.organizer_id]);
  const clash = members.find((m) => judges.has(m.user_id));
  if (clash) throw new HttpError(409, 'Someone on this team is judging or organizing this hackathon');
  const taken = await registeredMemberIds(id);
  if (members.some((m) => taken.has(m.user_id))) throw new HttpError(409, 'Someone on this team is already in another team for this hackathon');

  check(
    await admin.from('hackathon_registrations').insert({ hackathon_id: id, team_id: b.teamId, track: b.track || null, registered_by: userId }),
    'register team',
  );
  res.status(201).json({ success: true, data: { teamId: b.teamId } });
});

/** POST /hackathons/:id/withdraw { teamId } — before the deadline; removes the submission too. */
hackathonsRouter.post('/:id/withdraw', async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { teamId } = z.object({ teamId: z.uuid() }).parse(req.body);
  const h = await loadHackathon(id);
  if (!can.register(h.phase)) throw new HttpError(409, 'The deadline has passed, so the entry stays');
  await requireMember(teamId, res.locals.userId);
  check(await admin.from('hackathon_registrations').delete().eq('hackathon_id', id).eq('team_id', teamId), 'withdraw');
  res.json({ success: true, data: null });
});

const submissionSchema = z.object({
  teamId: z.uuid(),
  title: z.string().trim().min(3).max(120),
  summary: z.string().trim().min(20, 'Write at least a couple of sentences about the project').max(3000),
  repoUrl: optionalUrl,
  demoUrl: optionalUrl,
  track: z.string().trim().max(40).nullish(),
});

/** POST /hackathons/:id/submission — create or update the team's entry until the deadline. */
hackathonsRouter.post('/:id/submission', async (req, res) => {
  const { id } = idParam.parse(req.params);
  const b = submissionSchema.parse(req.body);
  const userId = res.locals.userId;
  const h = await loadHackathon(id);
  if (!can.submit(h.phase)) throw new HttpError(409, h.phase === 'upcoming' ? 'Submissions open when the hackathon starts' : 'The deadline has passed');
  await requireMember(b.teamId, userId);
  const { data: reg } = await admin.from('hackathon_registrations').select('track').eq('hackathon_id', id).eq('team_id', b.teamId).maybeSingle();
  if (!reg) throw new HttpError(409, 'Register your team first');
  const track = b.track || reg.track || null;
  if (h.tracks.length && track && !h.tracks.includes(track)) throw new HttpError(400, 'Pick one of the listed tracks');

  const row = must(
    await admin
      .from('hackathon_submissions')
      .upsert(
        {
          hackathon_id: id,
          team_id: b.teamId,
          title: b.title,
          summary: b.summary,
          repo_url: b.repoUrl ?? null,
          demo_url: b.demoUrl ?? null,
          track,
          submitted_by: userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'hackathon_id,team_id' },
      )
      .select('*')
      .single(),
    'save submission',
  );
  if (track !== reg.track) check(await admin.from('hackathon_registrations').update({ track }).eq('hackathon_id', id).eq('team_id', b.teamId), 'update track');
  res.json({ success: true, data: { id: row.id, checklist: submissionChecklist(row, h.tracks) } });
});

/** GET /hackathons/:id/judging — a judge's queue with their own scores (organizer can look too). */
hackathonsRouter.get('/:id/judging', async (req, res) => {
  const { id } = idParam.parse(req.params);
  const userId = res.locals.userId;
  const h = await loadHackathon(id);
  const judges = await judgeIds(id);
  const isJudge = judges.includes(userId);
  if (!isJudge && h.organizer_id !== userId) throw new HttpError(403, 'Only judges can see the judging queue');
  if (h.phase === 'upcoming' || h.phase === 'open') throw new HttpError(409, 'Judging starts after the deadline');

  const { data: subs } = await admin.from('hackathon_submissions').select('*').eq('hackathon_id', id).order('submitted_at');
  const list = (subs ?? []) as any[];
  const names = await teamNames(list.map((s) => s.team_id));
  const { data: scores } = list.length
    ? await admin.from('hackathon_scores').select('submission_id, judge_id, scores, comment').in('submission_id', list.map((s) => s.id))
    : { data: [] };
  const rows = (scores ?? []) as (ScoreRow & { comment: string | null })[];

  res.json({
    success: true,
    data: {
      phase: h.phase,
      rubric: h.rubric,
      canScore: isJudge && can.score(h.phase),
      progress: { judges: judges.length, submissions: list.length, scored: rows.filter((r) => r.judge_id === userId).length },
      submissions: list.map((s) => {
        const mine = rows.find((r) => r.submission_id === s.id && r.judge_id === userId);
        return {
          id: s.id,
          team: names.get(s.team_id) ?? 'Unnamed team',
          title: s.title,
          summary: s.summary,
          repoUrl: s.repo_url,
          demoUrl: s.demo_url,
          track: s.track,
          checklist: submissionChecklist(s, h.tracks),
          judgedBy: rows.filter((r) => r.submission_id === s.id).length,
          myScores: mine?.scores ?? null,
          myComment: mine?.comment ?? null,
        };
      }),
    },
  });
});

/** POST /hackathons/submissions/:id/score { scores: { impact: 8, ... }, comment? } */
hackathonsRouter.post('/submissions/:id/score', async (req, res) => {
  const { id } = idParam.parse(req.params);
  const b = z.object({ scores: z.record(z.string(), z.unknown()), comment: z.string().trim().max(1000).optional() }).parse(req.body);
  const userId = res.locals.userId;
  const { data: sub } = await admin.from('hackathon_submissions').select('hackathon_id').eq('id', id).maybeSingle();
  if (!sub) throw new HttpError(404, 'Submission not found');
  const h = await loadHackathon(sub.hackathon_id);
  if (!(await judgeIds(h.id)).includes(userId)) throw new HttpError(403, 'Only judges of this hackathon can score');
  if (!can.score(h.phase)) throw new HttpError(409, h.phase === 'results' ? 'Results are out, scores are final' : 'Judging starts after the deadline');

  const checked = checkScores(h.rubric, b.scores);
  if (!checked.ok) throw new HttpError(400, checked.error);
  check(
    await admin.from('hackathon_scores').upsert(
      { submission_id: id, judge_id: userId, scores: checked.scores, comment: b.comment || null, updated_at: new Date().toISOString() },
      { onConflict: 'submission_id,judge_id' },
    ),
    'save score',
  );
  res.json({ success: true, data: { scores: checked.scores } });
});

async function buildLeaderboard(h: Hackathon) {
  const { data: subs } = await admin.from('hackathon_submissions').select('id, team_id, title, track, submitted_at').eq('hackathon_id', h.id);
  const list = (subs ?? []) as any[];
  const { data: scores } = list.length
    ? await admin.from('hackathon_scores').select('submission_id, judge_id, scores').in('submission_id', list.map((s) => s.id))
    : { data: [] };
  const entries = leaderboard(h.rubric, list, (scores ?? []) as ScoreRow[]);
  const names = await teamNames(list.map((s) => s.team_id));
  const named = entries.map((e) => ({ ...e, team: names.get(e.teamId) ?? 'Unnamed team' }));
  return { entries: named, tracks: byTrack(named), unscored: named.filter((e) => !e.judges).length };
}

/** GET /hackathons/:id/leaderboard — judges and the organizer during judging, everyone after results. */
hackathonsRouter.get('/:id/leaderboard', async (req, res) => {
  const { id } = idParam.parse(req.params);
  const userId = res.locals.userId;
  const h = await loadHackathon(id);
  const insider = h.organizer_id === userId || (await judgeIds(id)).includes(userId);
  if (h.phase !== 'results' && !(insider && h.phase === 'judging')) throw new HttpError(403, 'Results are not out yet');
  res.json({ success: true, data: { phase: h.phase, rubric: h.rubric, ...(await buildLeaderboard(h)) } });
});

/** POST /hackathons/:id/publish — organizer closes judging; every team hears its rank. */
hackathonsRouter.post('/:id/publish', async (req, res) => {
  const { id } = idParam.parse(req.params);
  const h = await loadHackathon(id);
  requireOrganizer(h, res.locals.userId);
  if (!can.publish(h.phase)) throw new HttpError(409, h.phase === 'results' ? 'Results are already out' : 'Wait for the submission deadline');
  const board = await buildLeaderboard(h);
  if (!board.entries.some((e) => e.judges)) throw new HttpError(409, 'No submission has been scored yet');

  const publishedAt = new Date().toISOString();
  check(await admin.from('hackathons').update({ results_published_at: publishedAt }).eq('id', id), 'publish results');
  const members = await teamMembers(board.entries.map((e) => e.teamId));
  await Promise.all(
    members.map((m) => {
      const e = board.entries.find((x) => x.teamId === m.team_id)!;
      const text = e.rank ? `${e.team} placed #${e.rank} of ${board.entries.length}` : `${e.team} was not scored`;
      return sendPush(m.user_id, `${h.title}: results`, text, { kind: 'hackathon_results', path: `/events/${id}` });
    }),
  );
  res.json({ success: true, data: { publishedAt, winners: board.entries.filter((e) => e.rank === 1).map((e) => e.team) } });
});
