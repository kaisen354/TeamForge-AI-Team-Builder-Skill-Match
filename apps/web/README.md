# TeamForge WebView

The React and Vite app currently provides pending invitation review inside the Expo shell. The feed, project screens, and AI chat can use the same bridge when added.

Run `npm ci` and `npm run dev` from `apps/web`, or run `npm run build` and serve `dist` over HTTPS. Set the resulting URL in `EXPO_PUBLIC_WEB_URL` in the mobile app.

The shared `@teamforge/trust-bridge` package validates native messages. This screen waits for `UNLOCKED`, reports throttled activity, and discards the current approval card when locked. The native shell owns authentication and makes the approval API calls. The WebView receives approval content and status without receiving access or refresh tokens.
