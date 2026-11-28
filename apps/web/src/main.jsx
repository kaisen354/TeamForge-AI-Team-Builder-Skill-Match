import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { parseMessage, toWeb } from '@teamforge/trust-bridge';
import './style.css';

function post(type, fields = {}) {
  window.ReactNativeWebView?.postMessage(JSON.stringify({ type, ...fields }));
}

function App() {
  const [unlocked, setUnlocked] = useState(false);
  const [card, setCard] = useState(null);
  const [reviewExpired, setReviewExpired] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = false;
    let lastActivity = -Infinity;
    const activity = (event) => {
      const now = performance.now();
      if (!active || !event.isTrusted || now - lastActivity < 2_000) return;
      lastActivity = now;
      post('ACTIVITY');
    };
    const receive = (event) => {
      // Native messages reach document on Android and window on iOS.
      if (event.source !== null && event.source !== undefined) return;
      const data = parseMessage(toWeb, event.data);
      if (!data) return;
      if (data.type === 'LOCK') {
        active = false;
        setUnlocked(false);
        setCard(null);
        setReviewExpired(false);
        setPending(false);
        setMessage('');
      } else if (data.type === 'UNLOCKED') {
        active = true;
        setUnlocked(true);
      } else if (active && data.type === 'APPROVAL_CARD') {
        setCard(data);
        setReviewExpired(false);
        setPending(false);
      } else if (active && data.type === 'APPROVAL_STATUS') {
        setCard(null);
        setPending(false);
        setMessage(data.message);
      }
    };
    const events = ['pointerdown', 'keydown', 'scroll'];
    window.addEventListener('message', receive);
    document.addEventListener('message', receive);
    events.forEach((event) => window.addEventListener(event, activity, { capture: true, passive: true }));
    post('READY');
    return () => {
      window.removeEventListener('message', receive);
      document.removeEventListener('message', receive);
      events.forEach((event) => window.removeEventListener(event, activity, true));
    };
  }, []);

  useEffect(() => {
    if (!card) return;
    const timer = window.setTimeout(() => {
      setCard(null);
      setReviewExpired(true);
    }, Math.max(0, card.reviewExpiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [card]);

  if (!unlocked) return <main><h1>TeamForge</h1><p>Unlock in the mobile app to view invitations.</p></main>;

  return <main>
    <h1>Review invitations</h1>
    {card ? <article>
      <h2>Proposed invitation</h2>
      <p>{card.body}</p>
      {card.reason && <p><strong>Why this match</strong> {card.reason}</p>}
      <button disabled={pending} onClick={() => {
        setPending(true);
        post('APPROVE', { actionId: card.actionId, reviewExpiresAt: card.reviewExpiresAt });
      }}>Approve with biometrics</button>
    </article> : <>
      {reviewExpired && !pending && <p>Approval card expired. Review again to continue.</p>}
      <button disabled={pending} onClick={() => {
        setPending(true);
        setMessage('');
        post('REVIEW');
      }}>{reviewExpired ? 'Review again' : 'Review pending invitation'}</button>
    </>}
    {message && <p role="status">{message}</p>}
  </main>;
}

createRoot(document.getElementById('root')).render(<App />);
