# TeamForge repository layer

Supabase hosts the PostgreSQL database. Apply the project's SQL migrations in order to a development Supabase project. Supabase Auth provides the user ID, and its Data API forwards that identity to PostgreSQL for RLS. The Node repository uses `.from()` for table queries and `.rpc()` for database functions. Supabase Storage handles avatar files.

## Set up the Node module

Use Node 22 or later. From `apps/api`, run `npm ci` and `npm run check`. Set the three environment variables in `.env.example` in the Node process. Treat the service-role key as a server secret.

```js
import { createRepositoryLayer } from './src/repositories.js';

const repositories = createRepositoryLayer({
  url: process.env.SUPABASE_URL,
  publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
  serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
});

// In an API handler, use the authorization header of the incoming request.
const request = await repositories.forBearer(authorizationHeader);
const projects = await request.projects.list({ domain: 'fintech', limit: 20 });
```

`forBearer` verifies the JWT with Supabase `getClaims`. Map `UnauthenticatedError` to HTTP 401. The repositories bind writes to the verified user ID. User-scoped calls run under that user's RLS policies. Privileged RPCs accept the server-verified actor ID and have execution grants restricted to `service_role`.

## Integration contracts

- Direct client queries should select explicit columns from `users`, `projects`, and `teams`. `avatar_url` is the existing column name for the Storage object path. Upload to `avatars/<user-id>/<filename>` and retrieve a signed URL or use an authenticated Storage download.
- `availability` uses recurring UTC slots with Sunday as `0`. Split overnight slots at midnight. Matching uses the union of the team's slots and counts overlapping time once. The score gives up to 50 points for skill gaps filled and 30 for overlap. It uses ownership of a project in the same domain as the initial signal for the remaining 20 points. Signed-in students can read skill and availability rows for candidate discovery.
- `projects.findMatches(teamId)` returns a ranked list for team members and the project owner. Open role requirements and legacy project skill IDs both contribute to the gaps. The feed's `skillIds` filter applies to the legacy project-level skill array.
- `actions.recordInviteProposal()` writes a pending action and its trace. Store only trace details safe for its owner to read. The native shell calls `POST /actions/:id/step-up` after an OS biometric prompt, then `POST /actions/:id/approve/:grantId`. SQL binds the single-use grant to the verified JWT session and action. A successful approval creates the invite and one notification job in the same transaction. A retry with the original grant returns `noop` and the original invite ID. A separate worker will process `notification_outbox` and call Expo Push.
- Run `npm start` to serve these routes and `GET /actions/pending`. The server expects HTTPS termination in deployment. Grant issuance relies on the native shell performing the OS check. The service verifies grant freshness and ownership using the server clock and the verified JWT.
- `teams.issueNonce()` returns a nonce and its database expiry to the service that signs the QR token. Verify the QR signature and expiry before invoking `teams.joinByNonce()`. PostgreSQL consumes the nonce and inserts the membership atomically.

## Database checks

Run `supabase/checks/repository.sql` with `psql -v ON_ERROR_STOP=1` against a migrated development database as the database administrator. The check rolls back its fixtures. For future TypeScript consumers, generate types from the migrated database with `supabase gen types typescript --project-id <project-ref>`.
