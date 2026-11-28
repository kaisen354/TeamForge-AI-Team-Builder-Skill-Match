// Shapes from /api/hackathons and the small pieces every hackathon screen uses.
import { useState } from 'react';
import { errorText } from '../../lib/api';

export type Phase = 'upcoming' | 'open' | 'judging' | 'results';
export type Criterion = { key: string; label: string; weight: number };
export type Check = { id: string; ok: boolean; text: string };

export type HackathonSummary = {
  id: string;
  title: string;
  tagline: string | null;
  startsAt: string;
  submissionDeadline: string;
  phase: Phase;
  teams: number;
  submissions: number;
  role: 'organizer' | 'judge' | 'participant' | null;
};

export type Submission = { id: string; title: string; summary: string; repoUrl: string | null; demoUrl: string | null; track: string | null; updatedAt: string };

export type HackathonDetail = {
  id: string;
  title: string;
  tagline: string | null;
  description: string | null;
  startsAt: string;
  submissionDeadline: string;
  resultsPublishedAt: string | null;
  maxTeamSize: number;
  tracks: string[];
  rubric: Criterion[];
  phase: Phase;
  isOrganizer: boolean;
  isJudge: boolean;
  judges: { userId: string; name: string }[];
  teams: { teamId: string; name: string; track: string | null; submitted: boolean }[];
  myTeams: { teamId: string; name: string; size: number; tooBig: boolean }[];
  myRegistration: { teamId: string; name: string; track: string | null } | null;
  mySubmission: Submission | null;
  checklist: Check[];
};

export type JudgingQueue = {
  phase: Phase;
  rubric: Criterion[];
  canScore: boolean;
  progress: { judges: number; submissions: number; scored: number };
  submissions: (Omit<Submission, 'updatedAt'> & {
    team: string;
    checklist: Check[];
    judgedBy: number;
    myScores: Record<string, number> | null;
    myComment: string | null;
  })[];
};

export type LeaderboardEntry = {
  rank: number;
  submissionId: string;
  teamId: string;
  team: string;
  title: string;
  track: string | null;
  score: number;
  rawScore: number;
  judges: number;
  criteria: Record<string, number>;
};
export type Leaderboard = { phase: Phase; rubric: Criterion[]; entries: LeaderboardEntry[]; tracks: Record<string, LeaderboardEntry[]>; unscored: number };

export const phaseText: Record<Phase, { label: string; className: string }> = {
  upcoming: { label: 'Starts soon', className: 'border-line text-ink-soft' },
  open: { label: 'Submissions open', className: 'border-mint/50 text-mint-text bg-mint/5' },
  judging: { label: 'Judging', className: 'border-marker/50 text-marker bg-marker/5' },
  results: { label: 'Results out', className: 'border-coral/40 text-coral bg-coral/5' },
};

export function PhasePill({ phase }: { phase: Phase }) {
  const p = phaseText[phase];
  return <span className={`inline-block shrink-0 rounded-full border-[1.5px] px-3 py-0.5 text-[13px] font-bold ${p.className}`}>{p.label}</span>;
}

const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const when = (iso: string) => dateFmt.format(new Date(iso));

/** "in 3 days", "in 5 hours", "2 days ago" */
export function relative(iso: string, now = Date.now()): string {
  const diff = Date.parse(iso) - now;
  const abs = Math.abs(diff);
  const [n, unit] = abs >= 86_400_000 ? [Math.round(abs / 86_400_000), 'day'] : abs >= 3_600_000 ? [Math.round(abs / 3_600_000), 'hour'] : [Math.max(1, Math.round(abs / 60_000)), 'minute'];
  const text = `${n} ${unit}${n === 1 ? '' : 's'}`;
  return diff >= 0 ? `in ${text}` : `${text} ago`;
}

export function Checklist({ items }: { items: Check[] }) {
  if (!items.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-[15px]">
      {items.map((c) => (
        <li key={c.id} className={`flex items-center gap-2 ${c.ok ? 'text-mint-text' : 'text-ink-soft'}`}>
          <span aria-hidden className={`inline-flex size-5 items-center justify-center rounded-full border-[1.5px] text-[12px] ${c.ok ? 'border-mint bg-mint text-white' : 'border-line'}`}>
            {c.ok ? '✓' : ''}
          </span>
          <span>
            <span className="sr-only">{c.ok ? 'Done: ' : 'To do: '}</span>
            {c.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

export const inputClass = 'w-full rounded-xl border-[1.5px] border-line bg-card px-3 py-2.5 text-[16px] outline-none focus:border-marker';
export const labelClass = 'mb-1 block text-[14px] font-bold text-ink-soft';

/** Runs an API call with one busy flag and one message, like the Teams screen. */
export function useRunner(after?: () => unknown) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'mint' | 'coral'; text: string } | null>(null);
  async function run(key: string, fn: () => Promise<unknown>, success?: string) {
    setBusy(key);
    setNotice(null);
    try {
      await fn();
      if (success) setNotice({ tone: 'mint', text: success });
      await after?.();
      return true;
    } catch (e) {
      setNotice({ tone: 'coral', text: errorText(e) });
      return false;
    } finally {
      setBusy(null);
    }
  }
  return { busy, notice, setNotice, run };
}
