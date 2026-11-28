import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { embeddingProvider } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import type { Candidate } from '../lib/matching.js';
import { admin, must, type Db } from '../lib/supabase.js';
import { guardInput } from './guard.js';
import { buildOptions, recommend } from './options.js';
import { planTeam } from './planner.js';
import { propose } from './proposer.js';
import { retrieve } from './retriever.js';
import { score, type ScoreOutput } from './scorer.js';
import type { AiSource, Member, TeamOption, TeamPick, TeamPlan, TraceStep } from './types.js';

/**
 * The concierge as a LangGraph state graph:
 *
 *   validate → guard → planner → retrieve → score → compose → propose
 *
 * Every node reads the shared state and returns only the fields it changes. `trace` is the one
 * field with a reducer (node names can't reuse state keys, hence 'planner' for the plan step): each node appends its own step, so the run keeps a timed record.
 * At most 3 LLM calls (plan, score, propose), each with a fallback that needs no AI, and the
 * graph can never write anything except pending proposals.
 */
export const ConciergeState = Annotation.Root({
  // Input
  userId: Annotation<string>(),
  db: Annotation<Db>(),
  message: Annotation<string>(),
  projectId: Annotation<string | null>(),
  teamId: Annotation<string | null>(),
  exclude: Annotation<string[]>(),
  // Filled in by the nodes
  query: Annotation<string>(),
  runId: Annotation<string>(),
  plan: Annotation<TeamPlan>(),
  found: Annotation<Candidate[][]>(),
  scored: Annotation<ScoreOutput>(),
  options: Annotation<TeamOption[]>(),
  chosen: Annotation<TeamOption>(),
  actions: Annotation<any[]>(),
  draftSource: Annotation<AiSource>(),
  trace: Annotation<TraceStep[]>({ reducer: (all, step) => all.concat(step), default: () => [] }),
});

export type ConciergeStateType = typeof ConciergeState.State;
type Update = typeof ConciergeState.Update;

/** Wraps a node so its run time and a one-line summary land in `trace`. */
function timed(name: string, fn: (s: ConciergeStateType) => Promise<Update>, detail: (u: Update, s: ConciergeStateType) => string) {
  return async (s: ConciergeStateType): Promise<Update> => {
    const t = Date.now();
    const update = await fn(s);
    return { ...update, trace: [{ step: name, ms: Date.now() - t, detail: detail(update, s) }] };
  };
}

/** Checks what the user pointed at before any LLM call, and who must not be suggested. */
const validate = timed(
  'validate',
  async (s) => {
    if (s.projectId) {
      const { data } = await s.db.from('projects').select('id').eq('id', s.projectId).maybeSingle();
      if (!data) throw new HttpError(404, 'Project not found');
    }
    const exclude = [s.userId, ...(s.exclude ?? [])];
    if (s.teamId) {
      const { data: members } = await admin.from('team_members').select('user_id').eq('team_id', s.teamId);
      if (!members?.some((m: any) => m.user_id === s.userId)) throw new HttpError(403, 'You are not on that team');
      exclude.push(...members.map((m: any) => m.user_id));
    }
    return { exclude };
  },
  (u) => `${u.exclude!.length} people excluded (you and your team)`,
);

/** The request is data: flag injection, hide contact details, then open the agent_runs row. */
const guard = async (s: ConciergeStateType): Promise<Update> => {
  const t = Date.now();
  const g = guardInput(s.message);
  const run = must(await admin.from('agent_runs').insert({ user_id: s.userId, query: g.cleaned }).select('id').single(), 'start run');
  const detail = g.flagged ? 'instruction-like text found; treated as data' : g.redacted ? 'contact details removed' : 'clean';
  return { query: g.cleaned, runId: run.id, trace: [{ step: 'guard', ms: Date.now() - t, detail }] };
};

/** LLM call 1: roles, skills, days and domain (keyword planner if the LLM fails). */
const planNode = timed(
  'plan',
  async (s) => {
    const catalog = must(await admin.from('skills').select('id, name'), 'load skills') as { id: number; name: string }[];
    return { plan: await planTeam(s.query, catalog) };
  },
  ({ plan: p }) =>
    `${p!.source}: ${p!.slots.length} slots: ${p!.slots.map((x) => x.role).join(', ')}` +
    (p!.unknownSkills.length ? `; unknown skills dropped: ${p!.unknownSkills.join(', ')}` : ''),
);

/** One embedding call, then the multi-pass pgvector search per slot, in parallel. */
const retrieveNode = timed(
  'retrieve',
  async (s) => ({ found: await retrieve(s.db, s.plan, s.exclude) }),
  ({ found }, s) => `embeddings: ${embeddingProvider}; ` + found!.map((c, i) => `${s.plan.slots.at(i)?.role}: ${c.length}`).join(', '),
);

/** LLM call 2: rule score for everyone + one batched review that must cite evidence. */
const scoreNode = timed(
  'score',
  async (s) => ({ scored: await score(s.query, s.plan, s.found) }),
  ({ scored: r }) =>
    r!.llmUsed ? `rules + ${r!.source} review${r!.droppedNotes ? `; ${r!.droppedNotes} uncited notes dropped` : ''}` : 'rules only (LLM review unavailable)',
);

/** No LLM: 3 team options (best, most available, strongest skills) and the recommended one. */
const compose = timed(
  'compose',
  async (s) => {
    const options = buildOptions(s.scored.results);
    return { options, chosen: recommend(options) };
  },
  ({ options, chosen }) => options!.map((o) => `${o.label} ${o.optionScore}`).join(', ') + `; selected ${chosen!.label}`,
);

/** LLM call 3: intro drafts, then pending agent_actions. Nothing is sent until approved. */
const proposeNode = timed(
  'propose',
  async (s) => {
    const { actions, draftSource } = await propose({
      userId: s.userId,
      runId: s.runId,
      plan: s.plan,
      members: membersOf(s.chosen.picks),
      projectId: s.projectId,
      teamId: s.teamId,
    });
    return { actions, draftSource };
  },
  (u) => `${u.actions!.length} actions waiting for approval; drafts: ${u.draftSource}`,
);

export const conciergeGraph = new StateGraph(ConciergeState)
  .addNode('validate', validate)
  .addNode('guard', guard)
  .addNode('planner', planNode)
  .addNode('retrieve', retrieveNode)
  .addNode('score', scoreNode)
  .addNode('compose', compose)
  .addNode('propose', proposeNode)
  .addEdge(START, 'validate')
  .addEdge('validate', 'guard')
  .addEdge('guard', 'planner')
  .addEdge('planner', 'retrieve')
  .addEdge('retrieve', 'score')
  .addEdge('score', 'compose')
  .addEdge('compose', 'propose')
  .addEdge('propose', END)
  .compile({ name: 'concierge' });

export function membersOf(picks: TeamPick[]): Member[] {
  return picks.filter((p) => p.pick).map((p) => ({ role: p.slot.role, userId: p.pick!.user_id, name: p.pick!.full_name, why: p.pick!.why }));
}
