import { useEffect, useState } from 'react';
import { apiGet, errorText } from '../../lib/api';
import { Notice } from '../ui';
import type { Leaderboard as Board, LeaderboardEntry, Criterion } from './shared';

const medal = (rank: number) => (rank === 1 ? 'bg-marker text-white' : rank === 2 ? 'bg-ink/80 text-paper' : rank === 3 ? 'bg-coral text-white' : 'bg-line text-ink-soft');

/** Overall and per-track standings. `refresh` changes when scores or results change. */
export function Leaderboard({ hackathonId, refresh = 0 }: { hackathonId: string; refresh?: number }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<string>('overall');

  useEffect(() => {
    apiGet<Board>(`/hackathons/${hackathonId}/leaderboard`)
      .then((b) => {
        setBoard(b);
        setError('');
      })
      .catch((e) => setError(errorText(e)));
  }, [hackathonId, refresh]);

  if (error) return <Notice tone="ink">{error}</Notice>;
  if (!board) return <p className="text-ink-soft">Loading standings…</p>;

  const tracks = Object.keys(board.tracks);
  const list = view === 'overall' ? board.entries.filter((e) => e.judges) : (board.tracks[view] ?? []);

  return (
    <section className="mb-8">
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 className="text-[22px] font-bold">{board.phase === 'results' ? 'Results' : 'Live standings'}</h2>
        {board.phase !== 'results' && <span className="text-[14px] text-ink-soft">Only judges and the organizer see this</span>}
      </div>
      {tracks.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Standings view">
          {['overall', ...tracks].map((t) => (
            <button key={t} role="tab" aria-selected={view === t} onClick={() => setView(t)} className={`rounded-full border-[1.5px] px-3 py-1 text-[14px] font-bold ${view === t ? 'border-marker bg-marker text-white' : 'border-line text-ink-soft'}`}>
              {t === 'overall' ? 'Overall' : t}
            </button>
          ))}
        </div>
      )}
      {list.length === 0 ? (
        <Notice tone="ink">No scores yet.</Notice>
      ) : (
        <ol className="flex flex-col gap-2">
          {list.map((e) => (
            <Row key={e.submissionId} e={e} rubric={board.rubric} />
          ))}
        </ol>
      )}
      {board.unscored > 0 && view === 'overall' && (
        <p className="mt-3 text-[14px] text-ink-soft">
          {board.unscored} {board.unscored === 1 ? 'entry has' : 'entries have'} no scores yet and {board.unscored === 1 ? 'is' : 'are'} not ranked.
        </p>
      )}
      <p className="mt-3 text-[13px] text-ink-soft">Scores are evened out for judges who score everyone higher or lower than the rest. The number before the change is shown as "raw".</p>
    </section>
  );
}

function Row({ e, rubric }: { e: LeaderboardEntry; rubric: Criterion[] }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-2xl border-[1.5px] border-line bg-card">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 p-3 text-left">
        <span className={`inline-flex size-9 shrink-0 items-center justify-center rounded-full font-display font-extrabold ${medal(e.rank)}`} aria-label={`Rank ${e.rank}`}>
          {e.rank}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{e.title}</span>
          <span className="block truncate text-[14px] text-ink-soft">
            {e.team}
            {e.track ? ` · ${e.track}` : ''}
          </span>
        </span>
        <span className="text-right">
          <span className="block font-display text-[20px] font-extrabold">{e.score.toFixed(2)}</span>
          <span className="block text-[12px] text-ink-soft">raw {e.rawScore.toFixed(2)}</span>
        </span>
      </button>
      {open && (
        <div className="border-t-[1.5px] border-line px-3 py-3">
          <p className="mb-2 text-[14px] text-ink-soft">
            {e.judges} {e.judges === 1 ? 'judge' : 'judges'}, average per criterion:
          </p>
          <ul className="flex flex-col gap-1.5">
            {rubric.map((c) => {
              const v = e.criteria[c.key] ?? 0;
              return (
                <li key={c.key} className="grid grid-cols-[8rem_1fr_2.5rem] items-center gap-2 text-[14px]">
                  <span className="truncate">{c.label}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-line">
                    <span className="block h-full rounded-full bg-marker" style={{ width: `${v * 10}%` }} />
                  </span>
                  <span className="text-right font-bold">{v.toFixed(1)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </li>
  );
}
