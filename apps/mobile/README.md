# TeamForge mobile shell

The Expo shell owns biometric prompts, SecureStore, the inactivity timer, and the WebView. Android is the initial demo target. The iOS configuration includes the Face ID permission string.

## Try the flow

1. Apply the Supabase migrations through `0004_biometric_step_up.sql`. Create a confirmed email/password account and a pending invite proposal for that account to review.
2. Install and start `apps/api` with its server environment. Build and serve `apps/web` so the device can reach it. Copy `.env.example` to `.env` in `apps/mobile` and set the Supabase URL and publishable key plus the API and web URLs. Use HTTPS for deployed services.
3. In `apps/mobile`, run `npm ci` and `npm start`. Use a development build on a real device for the app-switcher and biometric checks.
4. Sign in with email. Let the countdown run to zero, unlock with biometrics, background the app past its grace period, and return. Open a pending invite to check the review timeout and approval. Each invitation approval prompts again.

| Rule | Default | `EXPO_PUBLIC_DEMO_FAST=true` |
| --- | --- | --- |
| Inactivity lock | 2 minutes | 20 seconds |
| Warning before lock | 10 seconds | 10 seconds |
| Background grace | 30 seconds | 8 seconds |
| Absolute cap | 15 minutes | 90 seconds |
| Approval card review | 45 seconds | 15 seconds |
| Server approval grant | 60 seconds | 60 seconds |

## How data moves

- The OS handles the biometric sample. Expo returns a success or failure result to the native app. The refresh token is stored in SecureStore and read after biometric unlock or while the app has an active trust window. The access token lives in native memory. Local locking clears that memory and unmounts the WebView. Email sign-in is available for browsing if biometrics are unavailable.
- The native shell checks elapsed time on resume, before sensitive operations, and on a timer. Touches and throttled WebView activity extend only the idle deadline. An opaque native shield covers inactive content, and platform screen-capture controls protect app-switcher previews.
- Both ends validate the shared Zod bridge messages. The WebView starts locked and clears the card when it receives `LOCK`. Its API access for this flow runs through the native shell, which sends only the approval card and status over the bridge.
- After a fresh biometric prompt, the shell requests a 60-second grant for the reviewed action. PostgreSQL binds the grant to the user, Supabase session, and action. Approval consumes that grant and writes the invite and outbox row atomically. Retrying the same successfully consumed grant returns the original invite. A different action requires a different grant.

The step-up endpoint trusts the official app to run the OS prompt before requesting a grant. A modified client with a valid session can request one directly. Hardware-backed assertions or platform attestation would be needed for stronger server-side assurance.

Run `npm test` for timer and freshness checks.
