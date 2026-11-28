import { createServer } from 'node:http';
import { createRepositoryLayer, UnauthenticatedError } from './repositories.js';

const repositories = createRepositoryLayer({
  url: process.env.SUPABASE_URL,
  publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
  serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
});
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

createServer(async (req, res) => {
  const [path] = (req.url ?? '').split('?');
  if (req.method === 'GET' && path === '/health') return reply(res, 200, { ok: true });

  const pending = req.method === 'GET' && path === '/actions/pending';
  const [, actionId, operation, grantId] = /^\/actions\/([^/]+)\/(step-up|approve)(?:\/([^/]+))?$/.exec(path) ?? [];
  const issue = req.method === 'POST' && uuid.test(actionId ?? '') && operation === 'step-up' && !grantId;
  const approve = req.method === 'POST' && uuid.test(actionId ?? '') && operation === 'approve' && uuid.test(grantId ?? '');
  if (!pending && !issue && !approve) return reply(res, 404, { error: 'Route unavailable' });

  try {
    const { actions } = await repositories.forBearer(req.headers.authorization);
    if (pending) return reply(res, 200, { action: await actions.latestPendingInvite() });
    if (issue) {
      const grant = await actions.issueApprovalGrant(actionId);
      return grant ? reply(res, 201, grant) : reply(res, 404, { error: 'Pending action unavailable' });
    }
    return reply(res, 200, await actions.approve(actionId, grantId));
  } catch (error) {
    if (error instanceof UnauthenticatedError) return reply(res, 401, { error: 'Sign in again' });
    if (error.cause?.code === '42501') return reply(res, 403, { error: 'Fresh approval required' });
    if (['22023', '23505'].includes(error.cause?.code)) return reply(res, 409, { error: 'Action unavailable' });
    return reply(res, 500, { error: 'Request failed' });
  }
}).listen(Number(process.env.PORT ?? 8080));
