import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { followUpGraph } from '../agent/followup.js';
import { conciergeGraph } from '../agent/graph.js';
import { refineRun } from '../agent/refine.js';
import { chooseOption, runConcierge } from '../agent/run.js';
import { aiConfig } from '../lib/ai.js';

export const agentRouter = Router();

// LLM calls cost money: 5 concierge runs per user per minute
const limiter = rateLimit({
  windowMs: 60_000,
  limit: 5,
  keyGenerator: (_req, res) => res.locals.userId,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests, try again in a minute' },
});

const bodySchema = z.object({
  message: z.string().trim().min(3, 'Tell the concierge what team you need').max(1000),
  projectId: z.uuid().optional(),
  teamId: z.uuid().optional(), // add people to a team you already have
});

/** POST /agent  { message, projectId?, teamId? } → team + pending approval cards */
agentRouter.post('/', limiter, async (req, res) => {
  const body = bodySchema.parse(req.body);
  const data = await runConcierge({ userId: res.locals.userId, db: res.locals.db, ...body });
  res.json({ success: true, data });
});

/** POST /agent/runs/:runId/options/:key → swap the pending invites to another of the 3 options */
agentRouter.post('/runs/:runId/options/:key', async (req, res) => {
  const { runId, key } = z.object({ runId: z.uuid(), key: z.enum(['best', 'available', 'skills']) }).parse(req.params);
  const data = await chooseOption(res.locals.userId, runId, key);
  res.json({ success: true, data });
});

/** POST /agent/runs/:runId/refine { instruction } → a new run, e.g. "swap Asha for someone free on weekends" */
agentRouter.post('/runs/:runId/refine', limiter, async (req, res) => {
  const { runId } = z.object({ runId: z.uuid() }).parse(req.params);
  const { instruction } = z.object({ instruction: z.string().trim().min(3).max(500) }).parse(req.body);
  const data = await refineRun(res.locals.userId, res.locals.db, runId, instruction);
  res.json({ success: true, data });
});

/** GET /agent/health → which providers are live, fallback counts, cooldowns (for Agent Ops) */
agentRouter.get('/health', (_req, res) => {
  res.json({ success: true, data: aiConfig() });
});

/** GET /agent/graph → the LangGraph graphs as Mermaid text, to show how the agents are wired */
agentRouter.get('/graph', async (_req, res) => {
  const [concierge, followUp] = await Promise.all([conciergeGraph.getGraphAsync(), followUpGraph.getGraphAsync()]);
  res.json({ success: true, data: { concierge: concierge.drawMermaid(), followUp: followUp.drawMermaid() } });
});
