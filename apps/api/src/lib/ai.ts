import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText, Output, type EmbeddingModel, type LanguageModel } from 'ai';
import type { z } from 'zod';
import { env } from '../env.js';

/**
 * The only file that knows which AI providers exist.
 *
 * LLM_PROVIDER = gemini | groq | openai | anthropic | openai_compatible | none
 * LLM_FALLBACK_PROVIDER = same list, tried when the primary fails (429 / 5xx / bad output).
 * After both, callers fall back to deterministic code, so the app works with NO key at all.
 */
export const EMBEDDING_DIM = 1536; // the size of users.embedding / projects.embedding in the database

export const PROVIDERS = ['gemini', 'groq', 'openai', 'anthropic', 'openai_compatible', 'none'] as const;
export type ProviderName = (typeof PROVIDERS)[number];
export type Tier = 'smart' | 'fast';

const DEFAULT_MODELS: Record<Exclude<ProviderName, 'none'>, Record<Tier, string>> = {
  gemini: { smart: env.GEMINI_MODEL, fast: 'gemini-3.5-flash-lite' },
  groq: { smart: 'openai/gpt-oss-120b', fast: 'openai/gpt-oss-20b' },
  openai: { smart: env.PLANNER_MODEL, fast: env.SCORER_MODEL },
  anthropic: { smart: 'claude-opus-5-5', fast: 'claude-haiku-5-5' },
  openai_compatible: { smart: env.PLANNER_MODEL, fast: env.SCORER_MODEL },
};

const openaiKey = env.OPENAI_API_KEY ?? env.LLM_API_KEY;

function hasKey(p: ProviderName): boolean {
  switch (p) {
    case 'gemini': return !!env.GEMINI_API_KEY;
    case 'groq': return !!env.GROQ_API_KEY;
    case 'anthropic': return !!env.ANTHROPIC_API_KEY;
    case 'openai': return !!openaiKey;
    case 'openai_compatible': return !!(env.LLM_API_KEY && env.LLM_BASE_URL);
    case 'none': return true;
  }
}

/** Explicit LLM_PROVIDER wins; otherwise the first provider that has a key. */
function detectPrimary(): ProviderName {
  if (env.LLM_PROVIDER) return env.LLM_PROVIDER;
  if (env.GEMINI_API_KEY) return 'gemini';
  if (env.GROQ_API_KEY) return 'groq';
  if (env.ANTHROPIC_API_KEY) return 'anthropic';
  if (env.LLM_API_KEY && env.LLM_BASE_URL) return 'openai_compatible';
  if (openaiKey) return 'openai';
  return 'none';
}

export const primaryProvider = detectPrimary();
export const fallbackProvider: ProviderName = env.LLM_FALLBACK_PROVIDER ?? 'none';

for (const p of [primaryProvider, fallbackProvider]) {
  if (!hasKey(p)) throw new Error(`LLM provider "${p}" is selected but its API key is missing. See apps/api/.env.example.`);
}

function makeModel(p: Exclude<ProviderName, 'none'>, tier: Tier): LanguageModel {
  const id = (tier === 'smart' ? env.LLM_SMART_MODEL : env.LLM_FAST_MODEL) ?? DEFAULT_MODELS[p][tier];
  switch (p) {
    case 'gemini': return createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY })(id);
    case 'groq': return createGroq({ apiKey: env.GROQ_API_KEY })(id);
    case 'anthropic': return createAnthropic({ apiKey: env.ANTHROPIC_API_KEY })(id);
    case 'openai': return createOpenAI({ apiKey: openaiKey })(id);
    case 'openai_compatible': return createOpenAI({ apiKey: env.LLM_API_KEY, baseURL: env.LLM_BASE_URL }).chat(id);
  }
}

const chain = [...new Set([primaryProvider, fallbackProvider])].filter((p): p is Exclude<ProviderName, 'none'> => p !== 'none');
const models = new Map(chain.map((p) => [p, { smart: makeModel(p, 'smart'), fast: makeModel(p, 'fast') }]));

/** true when at least one real LLM is configured (false = deterministic mode). */
export const llmEnabled = chain.length > 0;

// ---------- Health: cooldowns and counters (shown on GET /agent/health) ----------
const COOLDOWN_MS = 30_000;
const coolUntil = new Map<ProviderName, number>();
export const aiStats = {
  calls: {} as Record<string, number>,
  failures: {} as Record<string, number>,
  fallbacks: 0, // a call that needed a provider other than the primary, or deterministic code
  lastError: null as string | null,
};
const bump = (bag: Record<string, number>, key: string) => (bag[key] = (bag[key] ?? 0) + 1);

function statusOf(error: unknown): number | undefined {
  const e = error as any;
  return e?.statusCode ?? e?.lastError?.statusCode ?? e?.cause?.statusCode;
}

export type AiResult<T> = { output: T; provider: Exclude<ProviderName, 'none'> };

/** AbortSignal.timeout throws a TimeoutError (sometimes wrapped by the SDK's retry error). */
function isTimeout(error: unknown): boolean {
  const e = error as { name?: string; message?: string; lastError?: unknown } | undefined;
  return e?.name === 'TimeoutError' || /aborted due to timeout/i.test(e?.message ?? '') || (!!e?.lastError && isTimeout(e.lastError));
}

/**
 * Structured output through the provider chain. Returns null when every provider failed
 * (or none is configured), so the caller runs its deterministic fallback instead.
 * Never combines tools with structured output (Groq rejects that).
 */
export async function generateStructured<T>(opts: {
  label: string;
  tier: Tier;
  schema: z.ZodType<T>;
  instructions: string;
  prompt: string;
  /** base64 images (e.g. a photo of a project brief); providers without vision fail over to the next */
  images?: { data: string; mediaType: string }[];
  maxRetries?: number;
}): Promise<AiResult<T> | null> {
  const input = opts.images?.length
    ? {
        messages: [
          {
            role: 'user' as const,
            content: [
              { type: 'text' as const, text: opts.prompt },
              ...opts.images.map((img) => ({ type: 'file' as const, data: img.data, mediaType: img.mediaType })),
            ],
          },
        ],
      }
    : { prompt: opts.prompt };
  for (const p of chain) {
    if ((coolUntil.get(p) ?? 0) > Date.now()) continue;
    try {
      bump(aiStats.calls, p);
      const { output } = await generateText({
        model: models.get(p)![opts.tier],
        maxRetries: opts.maxRetries ?? 1,
        abortSignal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
        instructions: opts.instructions,
        ...input,
        output: Output.object({ schema: opts.schema }),
      });
      if (p !== primaryProvider) aiStats.fallbacks++;
      return { output: output as T, provider: p };
    } catch (error) {
      bump(aiStats.failures, p);
      const status = statusOf(error);
      // A timeout means the provider is overloaded too: skip it for the cooldown so later calls fall back at once
      if (status === 429 || (status !== undefined && status >= 500) || isTimeout(error)) coolUntil.set(p, Date.now() + COOLDOWN_MS);
      aiStats.lastError = `${opts.label} via ${p}: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`;
      console.warn(`[ai] ${aiStats.lastError}`);
    }
  }
  aiStats.fallbacks++;
  return null;
}

// ---------- Embeddings (Groq and Anthropic have none; use Gemini or OpenAI, else keyword-only) ----------
function pickEmbedder(): { name: ProviderName; model: EmbeddingModel | null; options?: Record<string, Record<string, any>> } {
  const want = env.EMBEDDING_PROVIDER ?? (env.GEMINI_API_KEY ? 'gemini' : openaiKey ? (env.LLM_BASE_URL ? 'openai_compatible' : 'openai') : 'none');
  if (want === 'gemini' && env.GEMINI_API_KEY) {
    return {
      name: 'gemini',
      model: createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY }).embeddingModel(env.GEMINI_EMBEDDING_MODEL),
      // Gemini must be asked for 1536 dims; its default is 3072
      options: { google: { outputDimensionality: EMBEDDING_DIM, taskType: 'SEMANTIC_SIMILARITY' } },
    };
  }
  if ((want === 'openai' || want === 'openai_compatible') && openaiKey) {
    return {
      name: want,
      model: createOpenAI({ apiKey: openaiKey, baseURL: want === 'openai_compatible' ? env.LLM_BASE_URL : undefined }).embeddingModel(env.EMBEDDING_MODEL),
    };
  }
  return { name: 'none', model: null };
}

const embedder = pickEmbedder();
export const embeddingProvider = embedder.name;
/** null = no embedding provider: matching runs on skills + availability only. */
export const embeddingModel = embedder.model;
export const embedOptions = embedder.options;

export function aiConfig() {
  return {
    primary: primaryProvider,
    fallback: fallbackProvider,
    chain: [...chain, 'deterministic'],
    embeddings: embeddingProvider,
    llmEnabled,
    coolingDown: [...coolUntil].filter(([, t]) => t > Date.now()).map(([p]) => p),
    stats: aiStats,
  };
}
