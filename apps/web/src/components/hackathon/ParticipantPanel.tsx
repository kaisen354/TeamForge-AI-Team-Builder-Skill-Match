import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import { Button, Notice } from '../ui';
import { Checklist, inputClass, labelClass, relative, useRunner, type HackathonDetail } from './shared';

/** For people on a team: register, then hand in and edit the entry until the deadline. */
export function ParticipantPanel({ h, reload }: { h: HackathonDetail; reload: () => Promise<void> }) {
  const { busy, notice, run } = useRunner(reload);
  const reg = h.myRegistration;
  const canRegister = h.phase === 'upcoming' || h.phase === 'open';

  if (!reg) {
    if (!canRegister) return null;
    return <RegisterForm h={h} busy={busy} run={run} notice={notice} />;
  }

  return (
    <section className="mb-8 rounded-2xl border-[1.5px] border-line bg-card p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-bold">Your entry</h2>
          <p className="text-[15px] text-ink-soft">
            {reg.name}
            {reg.track ? ` · ${reg.track}` : ''}
            {h.phase === 'open' && ` · closes ${relative(h.submissionDeadline)}`}
          </p>
        </div>
        {canRegister && (
          <Button
            tone="coral"
            busy={busy === 'withdraw'}
            onClick={() => window.confirm(`Withdraw ${reg.name}? Your submission will be deleted.`) && run('withdraw', () => api(`/hackathons/${h.id}/withdraw`, { teamId: reg.teamId }), 'Your team left the hackathon.')}
          >
            Withdraw
          </Button>
        )}
      </div>

      {h.phase === 'upcoming' && <Notice tone="ink">You're registered. Submissions open {relative(h.startsAt)}.</Notice>}
      {h.phase === 'open' && <SubmissionForm h={h} teamId={reg.teamId} busy={busy} run={run} />}
      {(h.phase === 'judging' || h.phase === 'results') &&
        (h.mySubmission ? (
          <div>
            <h3 className="font-bold">{h.mySubmission.title}</h3>
            <p className="mt-1 text-[15px] whitespace-pre-line text-ink-soft">{h.mySubmission.summary}</p>
            <Notice tone="ink">{h.phase === 'judging' ? 'Submissions are closed. Judges are scoring now.' : 'Results are out, see the leaderboard below.'}</Notice>
          </div>
        ) : (
          <Notice tone="coral">Your team did not submit before the deadline.</Notice>
        ))}

      {h.phase === 'open' && h.checklist.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-[15px] font-bold">Before the deadline</h3>
          <Checklist items={h.checklist} />
        </div>
      )}
      {notice && (
        <div className="mt-3">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      )}
    </section>
  );
}

type Run = ReturnType<typeof useRunner>['run'];

function RegisterForm({ h, busy, run, notice }: { h: HackathonDetail; busy: string | null; run: Run; notice: ReturnType<typeof useRunner>['notice'] }) {
  const eligible = h.myTeams.filter((t) => !t.tooBig);
  const [teamId, setTeamId] = useState(eligible[0]?.teamId ?? '');
  const [track, setTrack] = useState(h.tracks[0] ?? '');
  if (h.isOrganizer || h.isJudge) return null;

  return (
    <section className="mb-8 rounded-2xl border-[1.5px] border-marker/40 bg-card p-4">
      <h2 className="mb-1 text-[22px] font-bold">Take part</h2>
      <p className="mb-3 text-[15px] text-ink-soft">Teams of up to {h.maxTeamSize}. One team per person.</p>
      {h.myTeams.length === 0 ? (
        <Notice tone="ink">You need a team first. Ask the assistant to build one, or join a team from the Teams tab.</Notice>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            run('register', () => api(`/hackathons/${h.id}/register`, { teamId, track: track || null }), 'Your team is registered.');
          }}
        >
          <div>
            <label className={labelClass} htmlFor="hk-team">Team</label>
            <select id="hk-team" value={teamId} onChange={(e) => setTeamId(e.target.value)} className={inputClass}>
              {h.myTeams.map((t) => (
                <option key={t.teamId} value={t.teamId} disabled={t.tooBig}>
                  {t.name} ({t.size} {t.size === 1 ? 'person' : 'people'}){t.tooBig ? ' – too big' : ''}
                </option>
              ))}
            </select>
          </div>
          {h.tracks.length > 0 && (
            <div>
              <label className={labelClass} htmlFor="hk-track">Track</label>
              <select id="hk-track" value={track} onChange={(e) => setTrack(e.target.value)} className={inputClass}>
                {h.tracks.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </div>
          )}
          {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
          <Button type="submit" busy={busy === 'register'} disabled={!teamId}>
            Register team
          </Button>
        </form>
      )}
    </section>
  );
}

function SubmissionForm({ h, teamId, busy, run }: { h: HackathonDetail; teamId: string; busy: string | null; run: Run }) {
  const s = h.mySubmission;
  const [title, setTitle] = useState(s?.title ?? '');
  const [summary, setSummary] = useState(s?.summary ?? '');
  const [repoUrl, setRepoUrl] = useState(s?.repoUrl ?? '');
  const [demoUrl, setDemoUrl] = useState(s?.demoUrl ?? '');
  const [track, setTrack] = useState(s?.track ?? h.myRegistration?.track ?? h.tracks[0] ?? '');
  useEffect(() => {
    if (!s) return;
    setTitle(s.title);
    setSummary(s.summary);
    setRepoUrl(s.repoUrl ?? '');
    setDemoUrl(s.demoUrl ?? '');
  }, [s]);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        run('submit', () => api(`/hackathons/${h.id}/submission`, { teamId, title, summary, repoUrl, demoUrl, track: track || null }), s ? 'Submission updated.' : 'Submitted. You can edit it until the deadline.');
      }}
    >
      <div>
        <label className={labelClass} htmlFor="hk-sub-title">Project name</label>
        <input id="hk-sub-title" required minLength={3} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
      </div>
      <div>
        <label className={labelClass} htmlFor="hk-sub-summary">What it does and how you built it</label>
        <textarea id="hk-sub-summary" required minLength={20} maxLength={3000} rows={5} value={summary} onChange={(e) => setSummary(e.target.value)} className={inputClass} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={labelClass} htmlFor="hk-sub-repo">Code link</label>
          <input id="hk-sub-repo" type="url" placeholder="https://github.com/…" value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label className={labelClass} htmlFor="hk-sub-demo">Demo link</label>
          <input id="hk-sub-demo" type="url" placeholder="https://…" value={demoUrl} onChange={(e) => setDemoUrl(e.target.value)} className={inputClass} />
        </div>
      </div>
      {h.tracks.length > 0 && (
        <div>
          <label className={labelClass} htmlFor="hk-sub-track">Track</label>
          <select id="hk-sub-track" value={track} onChange={(e) => setTrack(e.target.value)} className={inputClass}>
            {h.tracks.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </div>
      )}
      <Button type="submit" tone="mint" busy={busy === 'submit'}>
        {s ? 'Save changes' : 'Submit project'}
      </Button>
    </form>
  );
}
