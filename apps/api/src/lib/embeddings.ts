import { embed, embedMany } from 'ai';
import { EMBEDDING_DIM, embedOptions, embeddingModel } from './ai.js';
import { admin, check, must } from './supabase.js';
import { env } from '../env.js';

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function checkDims(vector: number[]): number[] {
  if (vector.length !== EMBEDDING_DIM) {
    throw new Error(`Embedding has ${vector.length} dims, DB expects ${EMBEDDING_DIM}. Use a 1536-dim model (Gemini is asked for 1536 automatically).`);
  }
  return vector;
}

/** embed/embedMany retry 429s and 5xx with backoff themselves (maxRetries). null = no embedding provider. */
export async function embedText(text: string): Promise<number[] | null> {
  if (!embeddingModel) return null;
  const { embedding } = await embed({ model: embeddingModel, value: text, maxRetries: 4, providerOptions: embedOptions });
  return checkDims(embedding);
}

/** Never throws: on failure (or with no provider) matching runs on skills + availability only. */
export async function embedTexts(texts: string[]): Promise<(number[] | null)[]> {
  if (texts.length === 0 || !embeddingModel) return texts.map(() => null);
  try {
    const { embeddings } = await embedMany({ model: embeddingModel, values: texts, maxRetries: 2, providerOptions: embedOptions, abortSignal: AbortSignal.timeout(env.LLM_TIMEOUT_MS) });
    return embeddings.map(checkDims);
  } catch (error) {
    console.warn('[embeddings] failed, matching without semantic similarity', error);
    return texts.map(() => null);
  }
}

/** Everything that says what a student is good at, as one block of text. */
export async function userProfileText(userId: string): Promise<string> {
  const u = must(
    await admin
      .from('users')
      .select('full_name, bio, college, user_skills(level, skills(name)), availability(day_of_week), user_projects(title, domain, role)')
      .eq('id', userId)
      .single(),
    'load profile',
  ) as any;

  const skills = (u.user_skills ?? []).map((s: any) => `${s.skills?.name} (${s.level}/5)`).join(', ');
  const days = [...new Set((u.availability ?? []).map((a: any) => DAY.at(a.day_of_week)))].join(', ');
  const projects = (u.user_projects ?? [])
    .map((p: any) => `${p.title}${p.domain ? ` [${p.domain}]` : ''}${p.role ? ` as ${p.role}` : ''}`)
    .join('; ');

  return [
    `Name: ${u.full_name}`,
    `College: ${u.college ?? 'unspecified'}`,
    `Bio: ${u.bio ?? ''}`,
    `Skills: ${skills || 'none listed'}`,
    `Available: ${days || 'unspecified'}`,
    `Past projects: ${projects || 'none'}`,
  ].join('\n');
}

export async function projectText(projectId: string): Promise<string> {
  const p = must(
    await admin.from('projects').select('title, description, domain, required_skills').eq('id', projectId).single(),
    'load project',
  ) as any;
  const ids: number[] = p.required_skills ?? [];
  const skills = ids.length
    ? (must(await admin.from('skills').select('name').in('id', ids), 'load skills') as any[]).map((s) => s.name)
    : [];
  return [
    `Project: ${p.title}`,
    `Domain: ${p.domain ?? 'unspecified'}`,
    `Needs: ${skills.join(', ') || 'unspecified'}`,
    `Description: ${p.description ?? ''}`,
  ].join('\n');
}

export async function updateUserEmbedding(userId: string) {
  const embedding = await embedText(await userProfileText(userId));
  if (!embedding) return;
  check(await admin.from('users').update({ embedding }).eq('id', userId), 'save user embedding');
}

export async function updateProjectEmbedding(projectId: string) {
  const embedding = await embedText(await projectText(projectId));
  if (!embedding) return;
  check(await admin.from('projects').update({ embedding }).eq('id', projectId), 'save project embedding');
}
