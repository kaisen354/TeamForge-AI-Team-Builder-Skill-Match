# Mobile: Expo native shell

The native layer of TeamForge AI. It owns everything that should feel native and hosts the web app (`apps/web`) in a WebView for Discover and Concierge.

**Works without a backend**: with no Supabase keys in `.env` the app runs on built-in demo data (`lib/api/mock.ts`), so UI work and demos never block on other teams.

Stack: Expo SDK 58, Expo Router, React 19.3, React Native 0.88, TypeScript 6.

## Just want to see it?

Open the shared link in Expo Go; no install or laptop needed. See [Try the mobile app](../../README.md#-try-the-mobile-app) in the main README.

## Run it from source

```bash
cd apps/mobile
npm install
cp .env.example .env              # leave empty for demo mode
npx expo start --tunnel ngrok     # scan the QR with Expo Go
```

- **Use the tunnel.** Plain `npx expo start` (LAN mode) usually times out on phones when Windows marks the network as Public, because the firewall blocks it. `--tunnel ngrok` works across any network and needs no login. Plain `--tunnel` on SDK 58 needs an Expo account.
- Your phone loads the app from your laptop, so this link only works while `expo start` is running.
- Expo Go from the stores only runs the **latest** SDK (58). If it says the project is incompatible, run `npx expo install expo@latest && npx expo install --fix`.
- Before pushing, check: `npx tsc --noEmit` and `npx expo-doctor`.

## Email sign-in

With Supabase keys in `.env`, sign-in emails a 6-digit code (`app/login.tsx`, `lib/auth.tsx`). The same email has a link that opens the app and signs in. The web app (`apps/web`) uses the same flow. It depends on three settings in the Supabase dashboard, already set on the shared project:

- **Authentication → Emails → SMTP Settings**: a custom SMTP sender. Supabase's built-in sender only delivers to the project's team members, a few emails an hour, and its templates can't be edited.
- **Authentication → Emails → Templates**: "Magic link or OTP" and "Confirm sign up" include `{{ .Token }}`. The default templates contain only a link.
- **Authentication → URL Configuration → Redirect URLs**: `teamforge://**` and `exp://**`. Supabase refuses links to a bare IP address, so in Expo Go on LAN (`exp://192.168.x.x`) type the code; through a tunnel the link works too.

Demo accounts (`@demo.teamforge.app`) can't receive email, so the app sends none for them. Tap "Send login code", then print a code in `apps/api`: `npx tsx --env-file=.env scripts/login-code.ts aarav.sharma@demo.teamforge.app`. Or tap "Sign in with a password instead" and use the demo password (`SEED_PASSWORD` in `apps/api/.env`). Don't send codes to other made-up addresses: bounces hurt the sender's reputation.

Tests for the link parsing and error messages: `node --experimental-strip-types --test tests/email-login.test.mjs`.

## Connect the web app (Discover and Concierge)

Discover and Concierge show the web app (`apps/web`, React + Vite on port **5173**) in a WebView. With `EXPO_PUBLIC_WEB_URL` empty they show "Web app not connected".

1. Start the API and the web app (two terminals):
   ```bash
   cd apps/api && npm run dev        # http://localhost:8080/health
   cd apps/web && npm run dev        # http://localhost:5173 (forwards /api to 8080)
   ```
2. Pick the URL the phone will use:
   - **Phone on the same Wi-Fi as the laptop:** `http://<laptop Wi-Fi IPv4 from ipconfig>:5173`. Windows must allow inbound 5173. In an admin terminal: `netsh advfirewall firewall add rule name="TeamForge web 5173" dir=in action=allow protocol=TCP localport=5173`. Plain `http://` works only when the app runs from source (`npx expo start`), not on the published team link.
   - **Phone on mobile data, or a different network:** an HTTPS tunnel. `npx cloudflared tunnel --url http://localhost:5173` prints a `https://….trycloudflare.com` URL. Some networks block trycloudflare.com; if it fails with "connection forcibly closed", try another network or hotspot.
3. Set `EXPO_PUBLIC_WEB_URL` in `apps/mobile/.env` to that URL, with no trailing slash.
4. Add the same origin to `WEB_ORIGINS` in `apps/api/.env` (comma separated; keep `http://localhost:5173`), then restart the API.
5. Restart Expo with a cleared cache so the new value is bundled: `npx expo start -c --tunnel ngrok`. Reload the app on the phone.
6. Sign in on the phone: your own email (code or link), or a demo account with "Sign in with a password instead". Discover should show Projects and Concierge the Assistant, already signed in, without the web app's own tab bar.

A tunnel URL changes every time the tunnel restarts, so repeat steps 3–5 each time. For the published team link (EAS Update), the web app needs a stable HTTPS URL, i.e. a real deployment.

## Publish a new version to the team link (EAS Update)

The team link always opens the latest update on the `preview` channel of the Expo project `@aniketoreo/teamforge`. To publish:

```bash
npx eas-cli@latest login          # needs access to the Expo project; ask Aniket to add you
npx eas-cli@latest update --branch preview --environment preview --message "what changed" --platform all
```

Teammates get the new version the next time they open it. Expo Go may need to be closed and reopened once.

Notes on the config:
- `runtimeVersion` uses the `sdkVersion` policy (`exposdk:58.0.0`). Expo Go only loads updates with that runtime.
- `platforms` is iOS and Android only. The web experience is `apps/web`, not this app.

### Push notifications and voice input need a development build

Expo Go doesn't include these native modules, so the mic button is hidden and push is skipped there.

```bash
npx expo install expo-dev-client
npm run build:dev                 # cloud build, install the APK from the link
npx expo start --dev-client
```

Before relying on dev builds, change `runtimeVersion` in `app.json` to `{ "policy": "appVersion" }`.

Demo day: `npm run build:preview` gives a standalone APK that runs without your laptop.

## Troubleshooting

| Problem | Fix |
|---|---|
| Phone times out loading the app | Use `npx expo start --tunnel ngrok` |
| "Project is incompatible with this version of Expo Go" | Update Expo Go, or upgrade the SDK (see above) |
| App stuck on the white TeamForge screen | Close Expo Go fully and reopen. In development, check the terminal for a red error |
| Discover / Concierge show "Web app not connected" | Set `EXPO_PUBLIC_WEB_URL` in `.env` (see "Connect the web app" above) and restart with `npx expo start -c` |
| Web tab loads but API calls fail | Add the web URL's origin to `WEB_ORIGINS` in `apps/api/.env` and restart the API |
| `cloudflared` fails with "connection forcibly closed" | The network blocks trycloudflare.com; try another network or a phone hotspot |
| Windows: `Remove-Item node_modules` fails on long paths | Use `rm -rf node_modules` from Git Bash |
| `ERESOLVE` peer dependency errors on install | Use `npx expo install <pkg>` instead of `npm install <pkg>` so versions match the SDK |

## What's where

| Path | What |
|---|---|
| `app/_layout.tsx` | Providers + auth gate (signedOut → login, locked → unlock, signedIn → tabs) |
| `app/login.tsx`, `app/unlock.tsx` | Email OTP sign-in, fingerprint unlock |
| `app/(tabs)/index.tsx` | Discover → WebView `/feed` |
| `app/(tabs)/concierge.tsx` | Concierge → WebView `/concierge` + native mic button |
| `app/(tabs)/team.tsx` | Native: team, expiring QR code, members |
| `app/(tabs)/profile.tsx` | Native: skills, availability, theme, biometrics, push toggles |
| `app/qr-scan.tsx`, `app/join.tsx` | Camera scanner, `teamforge://join?code=` deep link |
| `components/AppWebView.tsx` | The hybrid core: session + theme injection, bridge, origin lock, Android back, offline fallback |
| `lib/api/` | `MobileApi` interface with `supabase.ts` (real) and `mock.ts` (demo) |
| `lib/auth.tsx` | Supabase session in SecureStore (chunked), biometric lock state |
| `lib/cache.tsx`, `lib/network.ts` | TanStack Query persisted to AsyncStorage: Team and Profile work offline |
| `lib/notifications.ts` | Push token → `users.push_token`, tap → route |
| `lib/voice.ts` | Speech recognition. Checks for the native module before loading it, so Expo Go doesn't crash |
| `../../packages/shared` | Contracts shared with web and backend |

How the other parts plug in: **[docs/INTEGRATION.md](../../docs/INTEGRATION.md)**.

## Demo script

1. Open the app → fingerprint unlock.
2. Discover loads already signed in. Profile → Theme → Dark: native and web switch together.
3. Concierge → mic → speak the goal → approve an invite (haptic) → second phone gets a push.
4. Team → show QR → second phone scans → joins with a haptic and the success sheet.
5. Airplane mode → Team and Profile still load with the offline banner.
# Testing biometric auto-lock

Set `EXPO_PUBLIC_DEMO_FAST=true` and restart Expo for a 20-second idle limit, 8-second background grace, and 90-second absolute cap. The defaults are 2 minutes, 30 seconds, and 15 minutes. The warning appears 10 seconds before expiry.

On an Android phone with an enrolled fingerprint, sign in by email and accept the biometric prompt, or enable biometrics from Profile. Let the idle limit expire, cancel the unlock prompt, then confirm that the app remains locked. Retry with your fingerprint. Test both a quick app switch and a switch longer than the background grace period. Use a development build to test Face ID on iOS. The old biometric preference is migrated to the restored account after a successful biometric unlock.

Supabase sessions continue to use native SecureStore. This integration gates app access and the WebView. SecureStore reads retain the existing OS access policy and do not individually prompt for biometrics. Invitation approval step-up is a separate integration.
