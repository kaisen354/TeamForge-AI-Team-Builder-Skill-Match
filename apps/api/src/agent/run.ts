import { aiConfig, embeddingProvider } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { admin, type Db } from '../lib/supabase.js';
import { conciergeGraph, type ConciergeStateType } from './graph.js';
import { sameTeam } from './options.js';
import { propose } from './proposer.js';
import type { Member, OptionKey, ScoredCandidate, TeamOption, TeamPick, TeamPlan } from './types.js';

type Input = { userId: string; db: Db; message: string; projectId?: string; teamId?: string; exclude?: string[] };

/**
 * Runs the concierge LangGraph (see graph.ts) and saves the outcome on its agent_runs row.
 * The graph is streamed so that, if a node throws, the trace so far is still saved.
 */
export async function runConcierge(input: Input) {
  const started = Date.now();
  let state: Partial<ConciergeStateType> = {};
  try {
    const stream = await conciergeGraph.stream(
      { userId: input.userId, db: input.db, message: input.message, projectId: input.projectId ?? null, teamId: input.teamId ?? null, exclude: input.exclude ?? [] },
      { streamMode: 'values' },
    );
    for await (const values of stream) state = values;
  } catch (error) {
    if (state.runId) {
      await admin
        .from('agent_runs')
        .update({ status: 'failed', trace: state.trace ?? [], error: error instanceof Error ? error.message : String(error), latency_ms: Date.now() - started })
        .eq('id', state.runId);
    }
    throw error;
  }

  const { runId, plan, scored, options, chosen, actions, draftSource, trace } = state as ConciergeStateType;
  const slimOptions = options.map((o, i) => slimOption(o, options.slice(0, i).find((p) => sameTeam(p.picks, o.picks))?.key ?? null));
  const result = {
    runId,
    plan: { teamName: plan.teamName, domain: plan.domain, days: plan.days, reasoning: plan.reasoning, unknownSkills: plan.unknownSkills },
    team: slimTeam(chosen.picks),
    options: slimOptions,
    selected: chosen.key,
    actions,
    llmReview: scored.llmUsed,
    ai: { planner: plan.source, scorer: scored.source, drafts: draftSource, embeddings: embeddingProvider, chain: aiConfig().chain, orchestrator: 'langgraph' },
    trace,
  };

  const latency = Date.now() - started;
  await admin
    .from('agent_runs')
    .update({
      status: 'done',
      plan,
      trace,
      result: { team: result.team, options: slimOptions, selected: chosen.key, projectId: input.projectId ?? null, teamId: input.teamId ?? null, ai: result.ai },
      latency_ms: latency,
    })
    .eq('id', runId);
  return { ...result, latencyMs: latency };
}

/**
 * Switch a run to another of its 3 options: pending invites of the run are rejected and new
 * pending invites are proposed for the chosen option. Still nothing is sent until approved.
 */
export async function chooseOption(userId: string, runId: string, key: OptionKey) {
  const { data: run } = await admin.from('agent_runs').select('id, user_id, plan, result').eq('id', runId).eq('user_id', userId).maybeSingle();
  if (!run?.result?.options) throw new HttpError(404, 'Run not found');
  const option = (run.result.options as ReturnType<typeof slimOption>[]).find((o) => o.key === key);
  if (!option) throw new HttpError(404, 'Option not found');
  if (run.result.selected === key) throw new HttpError(409, 'That option is already selected');

  const { data: existing } = await admin.from('agent_actions').select('id, type, status').eq('run_id', runId).eq('user_id', userId);
  const rows = existing ?? [];
  if (rows.some((a: any) => a.type === 'send_invite' && ['approved', 'executed'].includes(a.status))) {
    throw new HttpError(409, 'Invites from this suggestion were already sent');
  }

  const rejected = rows.filter((a: any) => a.type === 'send_invite' && a.status === 'pending').map((a: any) => a.id);
  if (rejected.length > 0) {
    await admin.from('agent_actions').update({ status: 'rejected', decided_at: new Date().toISOString() }).in('id', rejected).eq('status', 'pending');
  }
  const parent = rows.find((a: any) => a.type === 'create_team' && a.status !== 'rejected' && a.status !== 'failed');

  const members: Member[] = option.team.filter((t) => t.pick).map((t) => ({ role: t.role, userId: t.pick!.userId, name: t.pick!.name, why: t.pick!.why }));
  const { actions } = await propose({
    userId,
    runId,
    plan: run.plan as TeamPlan,
    members,
    projectId: run.result.projectId ?? null,
    teamId: run.result.teamId ?? null,
    parentId: parent?.id ?? null,
  });
  await admin.from('agent_runs').update({ result: { ...run.result, selected: key, team: option.team } }).eq('id', runId);
  return { selected: key, team: option.team, actions, rejected };
}

function slimTeam(picks: TeamPick[]) {
  return picks.map((p) => ({ role: p.slot.role, pick: p.pick && slim(p.pick), alternates: p.alternates.map(slim) }));
}

function slimOption(o: TeamOption, sameAs: OptionKey | null) {
  return { key: o.key, label: o.label, optionScore: o.optionScore, metrics: o.metrics, summary: o.summary, sameAs, team: slimTeam(o.picks) };
}

function slim(c: ScoredCandidate) {
  return {
    userId: c.user_id,
    name: c.full_name,
    avatarUrl: c.avatar_url,
    score: c.score,
    why: c.why,
    note: c.note,
    foundBy: c.pass,
    disagreement: c.disagreement,
    evidence: c.evidence,
  };
}
