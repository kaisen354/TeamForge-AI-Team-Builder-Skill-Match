# TeamForge AI: integration guide

How the four parts fit together, and exactly what each side must provide.
All shared types live in **`packages/shared/src`**. If you change a contract, change it there in the same PR as both sides.

```
apps/mobile   Expo native shell (Aniket)        ─┐
apps/web      React + Vite app in the WebView    ├─ import @teamforge/shared
apps/api      Express API + Gemini agent         │
supabase/     Postgres schema, RLS, RPCs        ─┘
```

| Who | Owns | Reads this section |
|---|---|---|
| Mobile | `apps/mobile` | everything, but mainly 1 and 5 |
| Web | `apps/web` pages | 1 (bridge), 2 (routes) |
| Backend + AI | `apps/api` | 3 (API), 4 (push) |
| Database | `supabase/` | 5 (DB contract) |

---

## 1. WebView bridge (mobile ↔ web)

Contract: `packages/shared/src/bridge.ts`. The web helper: `packages/shared/src/web-bridge.ts`.

**What the native shell does for the web app**
- Before your JS runs it sets `window.__TF_NATIVE__ = { accessToken, theme, platform, appVersion }` and `document.documentElement.dataset.theme`. Keep the access token in memory. The refresh token stays in the Expo app.
- It sends `AUTH` when the token refreshes, `UNLOCKED` when a session is handed to the page, and a best-effort `LOCK` before the WebView unmounts. It also sends `THEME`, `NETWORK`, `NAVIGATE`, and `VOICE_RESULT`.

**What the web app must do (≈20 lines)**: put this in a client provider at the root of `apps/web`:

```tsx
'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getNativeBoot, onNativeMessage, postToNative } from '@teamforge/shared/web-bridge';
// Keep the bearer token in memory and pass it to API fetches or to a
// Supabase client created with an accessToken callback.
let nativeAccessToken: string | null = null;

export function NativeBridge() {
  const router = useRouter();
  useEffect(() => {
    const boot = getNativeBoot();                     // null in a normal browser
    nativeAccessToken = boot?.accessToken ?? null;
    const off = onNativeMessage((msg) => {
      if (msg.type === 'AUTH') nativeAccessToken = msg.accessToken;
      if (msg.type === 'SIGNED_OUT' || msg.type === 'LOCK') {
        nativeAccessToken = null;
        // Clear user-specific UI and in-memory query caches here.
      }
      if (msg.type === 'THEME') document.documentElement.dataset.theme = msg.mode;
      if (msg.type === 'NAVIGATE') router.push(msg.path);
      if (msg.type === 'VOICE_RESULT') window.dispatchEvent(new CustomEvent('tf:voice', { detail: msg.text }));
    });
    postToNative({ type: 'READY' });                   // tells the shell it can send messages
    return off;
  }, [router]);
  return null;
}
```

**Messages the web app can send** (`postToNative(...)`):

| Message | Native result |
|---|---|
| `READY` | Shell starts sending THEME / AUTH / NETWORK |
| `ACTIVITY` | Extends the idle window. The shell injects listeners that emit this at most every two seconds. |
| `HAPTIC { kind }` | Vibration feedback (use `success` on Approve) |
| `ACTION_APPROVED { actionId }` | Success haptic |
| `OPEN_QR_SCAN` | Opens the native camera scanner |
| `SHOW_TEAM { teamId }` | Switches to the native Team tab |
| `START_VOICE` / `STOP_VOICE` | Native speech recognition → `VOICE_RESULT` |
| `OPEN_EXTERNAL { url }` | Opens in the system browser |
| `LOGOUT` | Signs out natively |

**Using it from the web app**: `apps/web/vite.config.ts` and `tsconfig.json` alias `@teamforge/shared` and `@teamforge/shared/web-bridge` to the TypeScript source, so no install step is needed. The glue lives in `apps/web/src/lib/native.ts`.

**Theme**: style dark mode with `[data-theme="dark"]` (Tailwind: `darkMode: ['selector', '[data-theme="dark"]']`). Brand blue is `#1D4ED8` (light) / `#3B82F6` (dark), so native and web look like one app.

**Security**: the shell compares the parsed origin with `EXPO_PUBLIC_WEB_URL`. External HTTP(S) links open in the system browser. Use HTTPS outside development.

## 2. Web routes the mobile app opens

| Tab | Route | Must work when |
|---|---|---|
| Discover | `/feed` | session injected via `__TF_NATIVE__` |
| Concierge | `/concierge` | same; should listen for `tf:voice` to fill the chat box |
| Push deep link | any path in `PushData.path` | same |

Pages should be mobile-first (viewport 360–430 px), no own bottom nav (the native tab bar is there), and should hide the web header when `isInNativeApp()` is true.

## 3. API contract (backend + AI)

Types: `packages/shared/src/api.ts`.

| Endpoint | Request | Response | Notes |
|---|---|---|---|
| `POST /api/match` | `MatchRequest` | `MatchResponse` | each candidate carries `reasons[]` and `breakdown`: this is the "why" |
| `POST /api/agent` | `AgentRequest` | `AgentResponse` | **never executes side effects**: proposes them as `agent_actions` rows with `status='pending'` and a `reason` |
| `POST /api/actions/:id/approve` | `ApproveRequest` | `ApproveResponse` | the only place an invite / message / team is actually created; sets `status='executed'`, `executed_at`, then sends a push |
| `POST /api/actions/:id/reject` | none | `{ id, status: 'rejected' }` | |

Auth: every route reads `Authorization: Bearer <supabase access token>` (the web app has it from the bridge). Use the service-role key only inside approve, after checking `action.user_id === caller`.

Agent tools (suggested): `search_candidates`, `score_match`, `draft_intro_message`, `suggest_role_split`, `propose_action` (inserts the pending row). Nothing else writes.

## 4. Push notifications (backend)

The mobile app saves each user's Expo push token in the **`push_tokens`** table (`user_id`, `token`) after login. The API reads it with the service-role key. To notify someone:

```ts
import { sendPush } from '@teamforge/shared/server/push';
await sendPush([token], {
  title: 'New team invite',
  body: 'Aniket invited you to Ledgerly as Frontend',
  data: { kind: 'invite', path: '/concierge' },   // or { kind: 'team_joined', screen: 'team' }
});
```

Send one when: an invite is executed (to the invitee), an invite is accepted / someone joins by QR (to the owner), the agent has pending actions (to the requester).

## 5. Database contract (Supabase)

Migrations run in order: `0001_init`, `0002_security_and_agent` (RLS on every table, `is_team_member()`, `agent_actions` statuses, `push_tokens`), `0003_api_grants`, and **`0004_mobile_integration`**, which adds:

- `teams.join_code_expires_at`
- `join_team(p_code)`: case-insensitive, ignores spaces, rejects expired codes
- `refresh_join_code(p_team)`: a new 8-character code valid for 15 minutes

Join codes use only `A–Z` (no I/O) and `2–9`, so the scanner's upper-casing never breaks them.

What the mobile app reads directly with the user's session (so RLS must allow it):

| Screen | Query |
|---|---|
| Profile | `users` (own row), `user_skills` + `skills(name)`, `availability`, count of `team_members` |
| Team | latest `team_members` row → `teams(created_by, …)` + `projects(title, domain)` + `team_members(user_id, role, users(full_name))`, plus pending `team_invites` shown as `invited` |
| QR | `rpc('refresh_join_code')`, `rpc('join_team')` |
| Push | `upsert push_tokens` (own row) |

`availability.day_of_week`: 0 = Sunday. The app maps time ranges to morning (06–12), afternoon (12–17), evening (17–23).

**Seed data**: `cd apps/api && npm run seed` creates 28 demo students with real auth accounts (password `SEED_PASSWORD` from `apps/api/.env`). Demo emails can't receive codes: on the phone use "Sign in with a password instead", or print a code with `apps/api/scripts/login-code.ts`.

## 6. Environment variables

| App | Variable | Value |
|---|---|---|
| mobile | `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | same Supabase project as web |
| mobile | `EXPO_PUBLIC_WEB_URL` | the web app (React + Vite, port 5173): the deployed HTTPS URL, or in dev `http://<laptop-ip>:5173` (same Wi-Fi, app run from source) or a tunnel URL (`npx cloudflared tunnel --url http://localhost:5173`). No trailing slash. |
| api | `WEB_ORIGINS` | comma-separated browser origins allowed to call the API: keep `http://localhost:5173` and add the deployed or tunnel URL |
| mobile | `EXPO_PUBLIC_USE_MOCKS` | `true` = demo data, no backend needed |
| web | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | publishable key only |
| web | `VITE_API_URL` | leave empty in dev: Vite proxies `/api` to `localhost:8080` |
| api (server only) | `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY` | never in web or mobile |

### Demo day: show the web app inside the mobile app

1. `npm run dev` in `apps/api` (port 8080) and in `apps/web` (port 5173; it forwards `/api` to the API).
2. Phone on the laptop's Wi-Fi: use `http://<laptop Wi-Fi IPv4>:5173` and allow inbound TCP 5173 in Windows Firewall. Otherwise: `npx cloudflared tunnel --url http://localhost:5173` and use the printed `https://….trycloudflare.com` URL (some networks block it; a phone hotspot usually works).
3. Put that URL in `apps/mobile/.env` as `EXPO_PUBLIC_WEB_URL`, and add its origin to `WEB_ORIGINS` in `apps/api/.env`. Restart the API.
4. `npx expo start -c --tunnel ngrok` in `apps/mobile` so the new value is bundled, then reload the app.
5. Sign in on the phone, then open Discover (`/feed`) and Concierge (`/concierge`): they load signed in, with no web tab bar.

The shell trusts only the exact origin in `EXPO_PUBLIC_WEB_URL`, and plain `http://` only in development builds, so the published Expo Go link needs a deployed HTTPS web app.

## 7. Integration checklist

- [ ] DB: migrations 0001–0004 applied, `npm run seed` in `apps/api`
- [ ] Web: bridge in `src/lib/native.ts`, `/feed` and `/concierge` deployed, dark theme via `data-theme`
- [ ] API: `/agent` writes pending actions only; approve executes + pushes
- [ ] Mobile: `.env` filled, `EXPO_PUBLIC_USE_MOCKS=false`, dev build installed for push and voice
- [ ] End-to-end: voice goal → approve invite → second phone gets push → scans QR → appears in Team
