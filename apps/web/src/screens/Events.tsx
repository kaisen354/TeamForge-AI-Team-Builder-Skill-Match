import { useCallback, useEffect, useState } from 'react';
import { apiGet, errorText } from '../lib/api';
import { Button, Notice, ScreenTitle } from '../components/ui';
import { CreateEvent } from '../components/hackathon/CreateEvent';
import { JudgePanel } from '../components/hackathon/JudgePanel';
import { Leaderboard } from '../components/hackathon/Leaderboard';
import { OrganizerPanel } from '../components/hackathon/OrganizerPanel';
import { ParticipantPanel } from '../components/hackathon/ParticipantPanel';
import { PhasePill, relative, when, type HackathonDetail, type HackathonSummary } from '../components/hackathon/shared';

const roleText = { organizer: 'You organize this', judge: "You're a judge", participant: 'Your team is in' } as const;

/** /events lists hackathons; /events/:id is one event. */
export function Events({ path, navigate }: { path: string; navigate: (path: string) => void }) {
  const id = path.match(/^\/events\/([0-9a-f-]{36})/i)?.[1];
  return id ? <EventDetail id={id} back={() => navigate('/events')} /> : <EventList open={(eid) => navigate(`/events/${eid}`)} />;
}

function EventList({ open }: { open: (id: string) => void }) {
  const [list, setList] = useState<HackathonSummary[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    apiGet<HackathonSummary[]>('/hackathons')
      .then(setList)
      .catch((e) => setError(errorText(e)));
  }, []);

  return (
    <>
      <ScreenTitle title="Hackathons" sub="Register your team, submit your project, see who won." />
      {creating ? (
        <CreateEvent onCreated={open} onCancel={() => setCreating(false)} />
      ) : (
        <Button tone="ghost" className="mb-5 border-[1.5px] border-line" onClick={() => setCreating(true)}>
          Organize a hackathon
        </Button>
      )}
      {error && <Notice>{error}</Notice>}
      {!list && !error && <p className="text-ink-soft">Loading…</p>}
      {list?.length === 0 && <Notice tone="ink">No hackathons yet. Organize the first one.</Notice>}
      <ul className="flex flex-col gap-3">
        {list?.map((h) => (
          <li key={h.id}>
            <button onClick={() => open(h.id)} className="w-full rounded-2xl border-[1.5px] border-line bg-card p-4 text-left hover:border-marker/50">
              <div className="mb-1 flex items-start justify-between gap-3">
                <span className="text-[19px] font-bold">{h.title}</span>
                <PhasePill phase={h.phase} />
              </div>
              {h.tagline && <p className="mb-2 text-[15px] text-ink-soft">{h.tagline}</p>}
              <p className="text-[14px] text-ink-soft">
                {h.phase === 'upcoming' && `Starts ${relative(h.startsAt)}`}
                {h.phase === 'open' && `Deadline ${relative(h.submissionDeadline)}`}
                {(h.phase === 'judging' || h.phase === 'results') && `Closed ${when(h.submissionDeadline)}`}
                {` · ${h.teams} ${h.teams === 1 ? 'team' : 'teams'} · ${h.submissions} submitted`}
              </p>
              {h.role && <p className="mt-1 text-[14px] font-bold text-marker">{roleText[h.role]}</p>}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function EventDetail({ id, back }: { id: string; back: () => void }) {
  const [h, setH] = useState<HackathonDetail | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  const load = useCallback(async () => {
    try {
      setH(await apiGet<HackathonDetail>(`/hackathons/${id}`));
      setRefresh((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  const showBoard = h && (h.phase === 'results' || (h.phase === 'judging' && (h.isOrganizer || h.isJudge)));
  const showJudging = h && (h.phase === 'judging' || h.phase === 'results') && (h.isJudge || h.isOrganizer);

  return (
    <>
      <button onClick={back} className="mb-3 py-2 font-bold text-marker">
        All hackathons
      </button>
      {error && <Notice>{error}</Notice>}
      {!h && !error && <p className="text-ink-soft">Loading…</p>}
      {h && (
        <>
          <header className="mb-5">
            <div className="flex items-start justify-between gap-3">
              <h1 className="text-[28px] leading-tight font-extrabold">{h.title}</h1>
              <PhasePill phase={h.phase} />
            </div>
            {h.tagline && <p className="mt-1 text-ink-soft">{h.tagline}</p>}
            <dl className="mt-3 grid grid-cols-2 gap-2 text-[14px]">
              <div className="rounded-xl border-[1.5px] border-line bg-card px-3 py-2">
                <dt className="text-ink-soft">Starts</dt>
                <dd className="font-bold">{when(h.startsAt)}</dd>
              </div>
              <div className="rounded-xl border-[1.5px] border-line bg-card px-3 py-2">
                <dt className="text-ink-soft">Deadline</dt>
                <dd className="font-bold">{when(h.submissionDeadline)}</dd>
              </div>
            </dl>
            {h.description && <p className="mt-3 text-[15px] whitespace-pre-line">{h.description}</p>}
            <p className="mt-3 text-[14px] text-ink-soft">
              Judged on {h.rubric.map((c) => c.label).join(', ')}
              {h.tracks.length > 0 && ` · Tracks: ${h.tracks.join(', ')}`}
            </p>
          </header>

          {h.phase === 'results' && <Leaderboard hackathonId={h.id} refresh={refresh} />}
          {h.isOrganizer && <OrganizerPanel h={h} reload={load} onPublished={load} />}
          {!h.isOrganizer && !h.isJudge && <ParticipantPanel h={h} reload={load} />}
          {h.isJudge && (h.phase === 'upcoming' || h.phase === 'open') && <Notice tone="ink">You're a judge. Scoring opens when submissions close, {relative(h.submissionDeadline)}.</Notice>}
          {showJudging && h.phase === 'judging' && <JudgePanel hackathonId={h.id} onScored={() => setRefresh((n) => n + 1)} />}
          {showBoard && h.phase === 'judging' && <Leaderboard hackathonId={h.id} refresh={refresh} />}
        </>
      )}
    </>
  );
}
