import { useCallback, useEffect, useState } from 'react';
import { api, apiGet, errorText } from '../../lib/api';
import { Button, Notice } from '../ui';
import { Checklist, inputClass, useRunner, type Criterion, type JudgingQueue } from './shared';

const SCALE = Array.from({ length: 10 }, (_, i) => i + 1);

/** The judging queue: one card per submission, 1–10 per criterion, a comment, saved per entry. */
export function JudgePanel({ hackathonId, onScored }: { hackathonId: string; onScored?: () => void }) {
  const [queue, setQueue] = useState<JudgingQueue | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const q = await apiGet<JudgingQueue>(`/hackathons/${hackathonId}/judging`);
      setQueue(q);
      setOpen((cur) => cur ?? q.submissions.find((s) => !s.myScores)?.id ?? null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [hackathonId]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <Notice>{error}</Notice>;
  if (!queue) return <p className="text-ink-soft">Loading the judging queue…</p>;

  const { progress } = queue;
  const pct = progress.submissions ? Math.round((progress.scored / progress.submissions) * 100) : 0;

  return (
    <section className="mb-8">
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 className="text-[22px] font-bold">Judging</h2>
        <span className="text-[15px] text-ink-soft">
          {queue.canScore ? `You scored ${progress.scored} of ${progress.submissions}` : `${progress.judges} judges, ${progress.submissions} entries`}
        </span>
      </div>
      {queue.canScore && (
        <div className="mb-4 h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Your judging progress">
          <div className="h-full rounded-full bg-mint transition-all" style={{ width: `${pct}%` }} />
        </div>
      )}
      {!queue.canScore && queue.phase === 'judging' && <Notice tone="ink">You're the organizer, so you can see entries but not score them.</Notice>}
      {queue.submissions.length === 0 && <Notice tone="ink">No team submitted before the deadline.</Notice>}
      <ul className="flex flex-col gap-3">
        {queue.submissions.map((s) => (
          <li key={s.id} className="rounded-2xl border-[1.5px] border-line bg-card">
            <button onClick={() => setOpen(open === s.id ? null : s.id)} aria-expanded={open === s.id} className="flex w-full items-center justify-between gap-3 p-4 text-left">
              <span>
                <span className="block font-bold">{s.title}</span>
                <span className="text-[14px] text-ink-soft">
                  {s.team}
                  {s.track ? ` · ${s.track}` : ''} · {s.judgedBy} {s.judgedBy === 1 ? 'judge' : 'judges'}
                </span>
              </span>
              {s.myScores ? <span className="text-[14px] font-bold text-mint-text">Scored</span> : queue.canScore && <span className="text-[14px] font-bold text-marker">To score</span>}
            </button>
            {open === s.id && (
              <div className="border-t-[1.5px] border-line p-4">
                <p className="text-[15px] whitespace-pre-line">{s.summary}</p>
                <div className="mt-2 flex flex-wrap gap-3 text-[15px] font-bold">
                  {s.repoUrl && (
                    <a href={s.repoUrl} target="_blank" rel="noreferrer noopener" className="text-marker underline">
                      Code
                    </a>
                  )}
                  {s.demoUrl && (
                    <a href={s.demoUrl} target="_blank" rel="noreferrer noopener" className="text-marker underline">
                      Demo
                    </a>
                  )}
                </div>
                <div className="mt-3">
                  <Checklist items={s.checklist} />
                </div>
                {queue.canScore && <ScoreForm submissionId={s.id} rubric={queue.rubric} initial={s.myScores} comment={s.myComment} onSaved={async () => {
                      await load();
                      onScored?.();
                    }} />}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ScoreForm({ submissionId, rubric, initial, comment: initialComment, onSaved }: { submissionId: string; rubric: Criterion[]; initial: Record<string, number> | null; comment: string | null; onSaved: () => Promise<void> }) {
  const [scores, setScores] = useState<Record<string, number>>(initial ?? {});
  const [comment, setComment] = useState(initialComment ?? '');
  const { busy, notice, run } = useRunner(onSaved);
  const missing = rubric.filter((c) => !scores[c.key]).length;
  const totalWeight = rubric.reduce((a, c) => a + c.weight, 0);
  const preview = missing ? null : rubric.reduce((a, c) => a + scores[c.key] * c.weight, 0) / totalWeight;

  return (
    <form
      className="mt-4 flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        run('save', () => api(`/hackathons/submissions/${submissionId}/score`, { scores, comment: comment || undefined }), 'Score saved.');
      }}
    >
      {rubric.map((c) => (
        <fieldset key={c.key}>
          <legend className="mb-1.5 flex w-full justify-between text-[15px] font-bold">
            <span>{c.label}</span>
            <span className="font-normal text-ink-soft">weight {Math.round((c.weight / totalWeight) * 100)}%</span>
          </legend>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={c.label}>
            {SCALE.map((n) => {
              const on = scores[c.key] === n;
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setScores((s) => ({ ...s, [c.key]: n }))}
                  className={`size-10 rounded-full border-[1.5px] text-[15px] font-bold ${on ? 'border-marker bg-marker text-white' : 'border-line bg-card text-ink-soft hover:border-marker'}`}
                >
                  {n}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
      <div>
        <label htmlFor={`cm-${submissionId}`} className="mb-1 block text-[14px] font-bold text-ink-soft">
          Note for the team (optional)
        </label>
        <textarea id={`cm-${submissionId}`} rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} className={inputClass} />
      </div>
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <div className="flex items-center justify-between gap-3">
        <span className="text-[15px] text-ink-soft">{preview === null ? `${missing} left to score` : `Weighted: ${preview.toFixed(2)} / 10`}</span>
        <Button type="submit" tone="mint" busy={busy === 'save'} disabled={missing > 0}>
          {initial ? 'Update score' : 'Save score'}
        </Button>
      </div>
    </form>
  );
}
