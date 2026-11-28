import { useCallback, useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { useSession } from './lib/session';
import { SignIn } from './screens/SignIn';
import { Concierge } from './screens/Concierge';
import { Match } from './screens/Match';
import { Teams } from './screens/Teams';
import { Profile } from './screens/Profile';
import { Events } from './screens/Events';
import { Avatar } from './components/ui';
import { inNative, useNativeBridge } from './lib/native';

type Tab = 'ask' | 'projects' | 'teams' | 'events' | 'me';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'ask', label: 'Assistant', icon: 'M4 5h16v10H9l-5 4V5z' },
  { id: 'projects', label: 'Projects', icon: 'M4 6h16M4 12h16M4 18h10' },
  { id: 'teams', label: 'Teams', icon: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 19c0-3 3-5 6-5s6 2 6 5m0-5c3 0 8 1 8 5' },
  { id: 'events', label: 'Events', icon: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3' },
  { id: 'me', label: 'Profile', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 8c0-4 3-6 7-6s7 2 7 6' },
];

// Each tab has a path, so the Expo shell can load one directly (/feed, /concierge) or NAVIGATE from a push.
const PATHS: Record<Tab, string> = { ask: '/concierge', projects: '/feed', teams: '/teams', events: '/events', me: '/profile' };
const readTab = (): Tab => {
  const legacy = window.location.hash.slice(1); // old #teams links
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const hit = (Object.keys(PATHS) as Tab[]).find((t) => PATHS[t] === path || t === legacy || path.startsWith(PATHS[t] + '/'));
  return hit ?? 'ask';
};

export default function App() {
  const session = useSession();
  const [tab, setTab] = useState<Tab>(readTab);
  const [path, setPath] = useState(() => window.location.pathname);
  const [invites, setInvites] = useState(0);
  const [name, setName] = useState('');
  const userId = session?.user.id;

  useEffect(() => {
    const onPop = () => {
      setTab(readTab());
      setPath(window.location.pathname);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((path: string) => {
    if (path !== window.location.pathname) window.history.pushState(null, '', path);
    setTab(readTab());
    setPath(window.location.pathname);
    window.scrollTo({ top: 0 });
  }, []);
  const { online } = useNativeBridge(navigate);

  useEffect(() => {
    if (!userId) return;
    supabase.from('users').select('full_name').eq('id', userId).single().then(({ data }) => setName(data?.full_name ?? ''));
    supabase
      .from('team_invites')
      .select('id', { count: 'exact', head: true })
      .eq('invitee_id', userId)
      .eq('status', 'pending')
      .then(({ count }) => setInvites(count ?? 0));
  }, [userId]);

  const go = (t: Tab) => navigate(PATHS[t]);
  const onInvitesChange = useCallback((n: number) => setInvites(n), []);

  if (session === undefined) return null;
  if (!session || !userId) {
    // In the Expo shell, sign-in and unlock happen in the native app; the page waits for its token.
    if (inNative) return <p className="px-5 pt-10 text-center text-ink-soft">Unlock TeamForge to continue.</p>;
    return <SignIn />;
  }

  const offline = !online && (
    <p role="status" className="mb-4 rounded-xl border-[1.5px] border-coral/40 px-4 py-2 text-[15px] text-coral">You're offline. Changes will fail until you reconnect.</p>
  );

  // Inside the Expo shell, the native tab bar and header take over: render the screen only.
  if (inNative) {
    return (
      <main className="mx-auto max-w-xl px-5 pt-4 pb-10">
        {offline}
        {tab === 'projects' && invites > 0 && (
          <button onClick={() => go('teams')} className="mb-5 flex w-full items-center justify-between rounded-2xl border-[1.5px] border-marker/40 bg-card p-4 text-left">
            <span className="font-bold">{invites === 1 ? 'You have a team invite' : `You have ${invites} team invites`}</span>
            <span className="font-bold text-marker">Review</span>
          </button>
        )}
        {tab === 'teams' && (
          <button onClick={() => go('projects')} className="mb-3 py-2 font-bold text-marker">Back to projects</button>
        )}
        {tab === 'ask' && <Concierge />}
        {tab === 'projects' && <Match userId={userId} />}
        {tab === 'teams' && <Teams userId={userId} onInvitesChange={onInvitesChange} />}
        {tab === 'events' && <Events path={path} navigate={navigate} />}
        {tab === 'me' && <Profile userId={userId} />}
      </main>
    );
  }

  return (
    <div className="mx-auto min-h-dvh max-w-xl">
      <div className="flex items-center justify-between px-5 pt-5 pb-2">
        <span className="font-display text-[17px] font-extrabold text-marker">TeamForge</span>
        <div className="flex items-center gap-2">
          {name && <Avatar name={name} size={30} />}
          <button onClick={() => supabase.auth.signOut()} className="rounded-full px-3 py-1.5 text-[15px] text-ink-soft hover:bg-ink/5 hover:text-ink">
            Sign out
          </button>
        </div>
      </div>

      <main className="px-5 pt-3 pb-32">
        {offline}
        {tab === 'ask' && <Concierge />}
        {tab === 'projects' && <Match userId={userId} />}
        {tab === 'teams' && <Teams userId={userId} onInvitesChange={onInvitesChange} />}
        {tab === 'events' && <Events path={path} navigate={navigate} />}
        {tab === 'me' && <Profile userId={userId} />}
      </main>

      <nav className="fixed inset-x-0 bottom-0 border-t-[1.5px] border-line bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur" aria-label="Main">
        <ul className="mx-auto flex max-w-xl">
          {TABS.map((t) => {
            const on = tab === t.id;
            return (
              <li key={t.id} className="flex-1">
                <button onClick={() => go(t.id)} aria-current={on ? 'page' : undefined} className={`relative flex w-full flex-col items-center gap-1 pt-2.5 pb-2 text-[13px] font-bold ${on ? 'text-marker' : 'text-ink-soft'}`}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={on ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d={t.icon} />
                  </svg>
                  {t.label}
                  {t.id === 'teams' && invites > 0 && (
                    <span className="absolute top-1.5 left-[calc(50%+6px)] min-w-5 rounded-full bg-coral px-1.5 text-[12px] leading-5 text-white" aria-label={`${invites} new invites`}>
                      {invites}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
