import { z } from 'zod';

const PROVIDERS = ['gemini', 'groq', 'openai', 'anthropic', 'openai_compatible', 'none'] as const;

const schema = z.object({
  PORT: z.coerce.number().default(8080),
  WEB_ORIGINS: z.string().default('http://localhost:5173'),
  SUPABASE_URL: z.url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  // AI providers. Pick with LLM_PROVIDER, or leave it unset to use the first key found.
  // With no key at all the API runs in deterministic mode (rules only, still fully usable).
  LLM_PROVIDER: z.enum(PROVIDERS).optional(),
  LLM_FALLBACK_PROVIDER: z.enum(PROVIDERS).optional(),
  /** Max wait per LLM / embedding call; after this we fall back (next provider, then deterministic). */
  LLM_TIMEOUT_MS: z.coerce.number().default(8000),
  LLM_SMART_MODEL: z.string().min(1).optional(), // overrides the provider's default planner model
  LLM_FAST_MODEL: z.string().min(1).optional(), // overrides the provider's default scorer/drafter model
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
  GEMINI_EMBEDDING_MODEL: z.string().default('gemini-embedding-001'),
  GROQ_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  LLM_API_KEY: z.string().min(1).optional(), // OpenAI, or any OpenAI-compatible API with LLM_BASE_URL
  LLM_BASE_URL: z.url().optional(),
  PLANNER_MODEL: z.string().default('gpt-4.1-mini'),
  SCORER_MODEL: z.string().default('gpt-4.1-mini'),
  EMBEDDING_PROVIDER: z.enum(['gemini', 'openai', 'openai_compatible', 'none']).optional(),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  EXPO_ACCESS_TOKEN: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const missing = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
  throw new Error(`Invalid or missing environment variables: ${missing}. Copy .env.example to .env.`);
}

export const env = parsed.data;
export const webOrigins = env.WEB_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
