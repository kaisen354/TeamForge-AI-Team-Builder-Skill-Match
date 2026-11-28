import { createClient } from '@supabase/supabase-js';

const profileColumns = 'id, full_name, bio, avatar_url, college, created_at';
const projectColumns = 'id, owner_id, title, description, domain, required_skills, created_at';
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

async function read(query) {
  const { data, error } = await query;
  if (error) {
    throw new Error('Supabase repository operation failed', { cause: error });
  }
  return data;
}

export class UnauthenticatedError extends Error {}

export function createRepositoryLayer({ url, publishableKey, serviceRoleKey }) {
  if (!url || !publishableKey || !serviceRoleKey || publishableKey === serviceRoleKey) {
    throw new Error('Set SUPABASE_URL and distinct publishable and service-role keys');
  }

  const authClient = createClient(url, publishableKey, { auth });
  const admin = createClient(url, serviceRoleKey, { auth });

  return {
    async forBearer(authorization) {
      const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1];
      if (!token) throw new UnauthenticatedError('A bearer token is required');

      const { data, error } = await authClient.auth.getClaims(token);
      if (error && error.status >= 500) {
        throw new Error('Supabase Auth is unavailable', { cause: error });
      }
      if (error || data?.claims?.role !== 'authenticated' || !data.claims.sub) {
        throw new UnauthenticatedError('Invalid Supabase access token');
      }

      const userId = data.claims.sub;
      const sessionId = data.claims.session_id;
      const user = createClient(url, publishableKey, { accessToken: async () => token });

      return {
        userId,
        profiles: {
          get(id = userId) {
            return read(user.from('users').select(profileColumns).eq('id', id).maybeSingle());
          },
          updateOwn({ fullName, bio, avatarPath, college }) {
            return read(user.from('users')
              .update({ full_name: fullName, bio, avatar_url: avatarPath, college })
              .eq('id', userId).select(profileColumns).single());
          },
        },
        projects: {
          list({ domain, skillIds = [], offset = 0, limit = 20 } = {}) {
            if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000
              || !Number.isInteger(limit) || limit < 1 || limit > 50) {
              throw new RangeError('Invalid project page');
            }
            let query = user.from('projects').select(projectColumns);
            if (domain) query = query.eq('domain', domain);
            if (skillIds.length) query = query.contains('required_skills', skillIds);
            return read(query.order('created_at', { ascending: false, nullsFirst: false })
              .order('id', { ascending: false }).range(offset, offset + limit - 1));
          },
          openRoles(projectId) {
            return read(user.from('project_roles').select('id, title, role_skills(skill_id)')
              .eq('project_id', projectId).eq('is_open', true).order('title'));
          },
          findMatches(teamId, limit = 10) {
            return read(user.rpc('find_matches', { p_team_id: teamId, p_limit: limit }));
          },
        },
        actions: {
          latestPendingInvite() {
            return read(user.from('agent_actions').select('id, payload, reason')
              .eq('user_id', userId).eq('type', 'send_invite').eq('status', 'pending')
              .order('created_at', { ascending: false }).order('id', { ascending: false })
              .limit(1).maybeSingle());
          },
          get(actionId) {
            return read(user.from('agent_actions')
              .select('id, type, payload, reason, status, created_at')
              .eq('id', actionId).maybeSingle());
          },
          recordInviteProposal({ teamId, recipientId, body, reason, trace }) {
            return read(admin.rpc('record_invite_proposal', {
              p_actor_id: userId, p_team_id: teamId, p_recipient_id: recipientId,
              p_body: body, p_reason: reason, p_trace: trace ?? {},
            }).single());
          },
          issueApprovalGrant(actionId) {
            if (!sessionId) throw new UnauthenticatedError('A Supabase session is required');
            return read(admin.rpc('issue_approval_grant', {
              p_action_id: actionId, p_actor_id: userId, p_session_id: sessionId,
            }).maybeSingle());
          },
          approve(actionId, grantId) {
            if (!sessionId) throw new UnauthenticatedError('A Supabase session is required');
            return read(admin.rpc('approve_action', {
              p_action_id: actionId, p_actor_id: userId, p_session_id: sessionId, p_grant_id: grantId,
            }).single());
          },
          reject(actionId) {
            return read(admin.from('agent_actions').update({ status: 'rejected' })
              .eq('id', actionId).eq('user_id', userId).eq('status', 'pending')
              .select('id, status').maybeSingle());
          },
        },
        teams: {
          create(projectId, name) {
            return read(admin.rpc('create_project_team', {
              p_project_id: projectId, p_actor_id: userId, p_name: name,
            }));
          },
          issueNonce(teamId) {
            return read(admin.rpc('issue_team_nonce', {
              p_team_id: teamId, p_actor_id: userId,
            }).maybeSingle());
          },
          // The service verifies the QR signature and expiry before calling this method.
          joinByNonce(nonce) {
            return read(admin.rpc('join_team', {
              p_nonce: nonce, p_user_id: userId,
            }).single());
          },
        },
      };
    },
  };
}
