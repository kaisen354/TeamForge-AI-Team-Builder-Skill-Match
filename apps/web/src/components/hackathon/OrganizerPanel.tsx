import { useEffect, useState } from 'react';
import { api, apiGet } from '../../lib/api';
import { Avatar, Button, Notice } from '../ui';
import { inputClass, useRunner, type HackathonDetail } from './shared';

type Person = { userId: string; name: string; college: string | null };

/** For the organizer: pick judges, see who's in, publish results once judging is done. */
export function OrganizerPanel({ h, reload, onPublished }: { h: HackathonDetail; reload: () => Promise<void>; onPublished: () => void }) {
  const { busy, notice, setNotice, run } = useRunner(reload);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Person[]>([]);
  const editable = h.phase !== 'results';

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return setFound([]);
    const t = setTimeout(() => {
      apiGet<Person[]>(`/hackathons/${h.id}/people?q=${encodeURIComponent(term)}`)
        .then((list) => setFound(list.filter((p) => !h.judges.some((j) => j.userId === p.userId))))
        .catch(() => setFound([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, h.id, h.judges]);

  const submitted = h.teams.filter((t) => t.submitted).length;

  async function publish() {
    if (!window.confirm('Publish results? Everyone will see the leaderboard and scores can no longer change.')) return;
    let winners: string[] = [];
    const ok = await run('publish', async () => {
      winners = (await api<{ winners: string[] }>(`/hackathons/${h.id}/publish`)).winners;
    });
    if (ok) {
      setNotice({ tone: 'mint', text: `Results are out. Winner: ${winners.join(', ')}` });
      onPublished();
    }
  }

  return (
    <section className="mb-8 rounded-2xl border-[1.5px] border-line bg-card p-4">
      <h2 className="mb-1 text-[22px] font-bold">Organizer</h2>
      <p className="mb-4 text-[15px] text-ink-soft">
        {h.teams.length} {h.teams.length === 1 ? 'team' : 'teams'} registered, {submitted} submitted.
      </p>

      <h3 className="mb-2 font-bold">Judges</h3>
      {h.judges.length === 0 && <p className="mb-2 text-[15px] text-ink-soft">No judges yet. Add at least one before the deadline.</p>}
      <ul className="mb-3 flex flex-col gap-2">
        {h.judges.map((j) => (
          <li key={j.userId} className="flex items-center gap-3">
            <Avatar name={j.name} size={32} />
            <span className="flex-1 font-bold">{j.name}</span>
            {editable && (
              <Button
                tone="ghost"
                className="px-3"
                busy={busy === `rm-${j.userId}`}
                onClick={() => window.confirm(`Remove ${j.name}? Their scores will be deleted.`) && run(`rm-${j.userId}`, () => api(`/hackathons/${h.id}/judges/${j.userId}/remove`), `${j.name} is no longer a judge.`)}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <div className="mb-4">
          <label htmlFor="hk-judge-search" className="sr-only">
            Find a judge by name
          </label>
          <input id="hk-judge-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add a judge: type a name" className={inputClass} autoComplete="off" />
          {found.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1">
              {found.map((p) => (
                <li key={p.userId}>
                  <button
                    disabled={busy === `add-${p.userId}`}
                    onClick={async () => {
                      if (await run(`add-${p.userId}`, () => api(`/hackathons/${h.id}/judges`, { userId: p.userId }), `${p.name} is now a judge.`)) setQ('');
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-ink/5"
                  >
                    <Avatar name={p.name} size={28} />
                    <span className="flex-1">
                      <span className="font-bold">{p.name}</span>
                      {p.college && <span className="text-[14px] text-ink-soft"> · {p.college}</span>}
                    </span>
                    <span className="text-[14px] font-bold text-marker">Add</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {h.teams.length > 0 && (
        <>
          <h3 className="mb-2 font-bold">Teams</h3>
          <ul className="mb-4 flex flex-col gap-1 text-[15px]">
            {h.teams.map((t) => (
              <li key={t.teamId} className="flex justify-between gap-3">
                <span>
                  {t.name}
                  {t.track && <span className="text-ink-soft"> · {t.track}</span>}
                </span>
                <span className={t.submitted ? 'font-bold text-mint-text' : 'text-ink-soft'}>{t.submitted ? 'Submitted' : 'Not yet'}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {h.phase === 'judging' && (
        <Button tone="marker" className="w-full" busy={busy === 'publish'} onClick={publish}>
          Publish results
        </Button>
      )}
      {notice && (
        <div className="mt-3">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      )}
    </section>
  );
}
