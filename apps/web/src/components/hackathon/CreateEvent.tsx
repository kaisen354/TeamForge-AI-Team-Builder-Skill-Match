import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import { Button, Notice } from '../ui';
import { inputClass, labelClass, useRunner, type Criterion } from './shared';

const DEFAULT_RUBRIC: Criterion[] = [
  { key: 'impact', label: 'Impact', weight: 3 },
  { key: 'technical', label: 'Technical depth', weight: 3 },
  { key: 'design', label: 'Design and UX', weight: 2 },
  { key: 'presentation', label: 'Demo and pitch', weight: 2 },
];

/** A local date-time string for <input type="datetime-local">, `days` from now at 10:00. */
function localInput(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(10, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const keyOf = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'c$1')
    .slice(0, 24) || 'criterion';

/** The organizer's form: dates, team size, tracks and the judging rubric. */
export function CreateEvent({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel: () => void }) {
  const [title, setTitle] = useState('');
  const [tagline, setTagline] = useState('');
  const [description, setDescription] = useState('');
  const [startsAt, setStartsAt] = useState(localInput(0));
  const [deadline, setDeadline] = useState(localInput(2));
  const [maxTeamSize, setMaxTeamSize] = useState(4);
  const [tracks, setTracks] = useState('');
  const [rubric, setRubric] = useState<Criterion[]>(DEFAULT_RUBRIC);
  const { busy, notice, setNotice, run } = useRunner();

  const totalWeight = rubric.reduce((a, c) => a + c.weight, 0);
  const setCriterion = (i: number, patch: Partial<Criterion>) => setRubric((r) => r.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const keys = rubric.map((c) => keyOf(c.label));
    if (new Set(keys).size !== keys.length) return setNotice({ tone: 'coral', text: 'Two criteria have the same name' });
    let id = '';
    const ok = await run('create', async () => {
      const out = await api<{ id: string }>('/hackathons', {
        title,
        tagline: tagline || undefined,
        description: description || undefined,
        startsAt: new Date(startsAt).toISOString(),
        submissionDeadline: new Date(deadline).toISOString(),
        maxTeamSize,
        tracks: tracks
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        rubric: rubric.map((c, i) => ({ key: keys[i], label: c.label.trim(), weight: c.weight })),
      });
      id = out.id;
    });
    if (ok) onCreated(id);
  }

  return (
    <form onSubmit={submit} className="mb-8 flex flex-col gap-4 rounded-2xl border-[1.5px] border-marker/40 bg-card p-4">
      <h2 className="text-[22px] font-bold">Organize a hackathon</h2>
      <div>
        <label className={labelClass} htmlFor="hk-title">Name</label>
        <input id="hk-title" required minLength={3} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} placeholder="Campus Build Weekend" />
      </div>
      <div>
        <label className={labelClass} htmlFor="hk-tagline">One line about it</label>
        <input id="hk-tagline" maxLength={200} value={tagline} onChange={(e) => setTagline(e.target.value)} className={inputClass} placeholder="48 hours to build something your college will use" />
      </div>
      <div>
        <label className={labelClass} htmlFor="hk-desc">Problem statement and rules</label>
        <textarea id="hk-desc" rows={4} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={labelClass} htmlFor="hk-start">Starts</label>
          <input id="hk-start" type="datetime-local" required value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label className={labelClass} htmlFor="hk-deadline">Submission deadline</label>
          <input id="hk-deadline" type="datetime-local" required value={deadline} onChange={(e) => setDeadline(e.target.value)} className={inputClass} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
        <div>
          <label className={labelClass} htmlFor="hk-size">Max team size</label>
          <input id="hk-size" type="number" min={1} max={10} value={maxTeamSize} onChange={(e) => setMaxTeamSize(Number(e.target.value))} className={inputClass} />
        </div>
        <div>
          <label className={labelClass} htmlFor="hk-tracks">Tracks (comma separated, optional)</label>
          <input id="hk-tracks" value={tracks} onChange={(e) => setTracks(e.target.value)} className={inputClass} placeholder="Fintech, Health, Open" />
        </div>
      </div>

      <fieldset className="rounded-xl border-[1.5px] border-line p-3">
        <legend className="px-1 text-[14px] font-bold text-ink-soft">Judging rubric (judges score each 1–10)</legend>
        <div className="flex flex-col gap-2">
          {rubric.map((c, i) => (
            <div key={i} className="flex items-center gap-2">
              <input aria-label={`Criterion ${i + 1} name`} required minLength={2} maxLength={40} value={c.label} onChange={(e) => setCriterion(i, { label: e.target.value })} className={`${inputClass} flex-1`} />
              <label className="flex items-center gap-1 text-[14px] text-ink-soft">
                Weight
                <input type="number" min={1} max={10} value={c.weight} onChange={(e) => setCriterion(i, { weight: Math.max(1, Number(e.target.value)) })} className={`${inputClass} w-16`} />
              </label>
              <span className="w-10 text-right text-[13px] text-ink-soft">{Math.round((c.weight / totalWeight) * 100)}%</span>
              <Button type="button" tone="ghost" className="px-3" aria-label={`Remove ${c.label}`} disabled={rubric.length === 1} onClick={() => setRubric((r) => r.filter((_, j) => j !== i))}>
                ✕
              </Button>
            </div>
          ))}
        </div>
        {rubric.length < 8 && (
          <Button type="button" tone="ghost" className="mt-2" onClick={() => setRubric((r) => [...r, { key: '', label: '', weight: 1 }])}>
            Add criterion
          </Button>
        )}
      </fieldset>

      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <div className="flex gap-2">
        <Button type="submit" busy={busy === 'create'} className="flex-1">
          Create hackathon
        </Button>
        <Button type="button" tone="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
