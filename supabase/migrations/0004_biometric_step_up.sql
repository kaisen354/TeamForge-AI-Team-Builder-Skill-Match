create table private.approval_grants (
  id uuid primary key default gen_random_uuid(),
  action_id uuid not null references public.agent_actions(id) on delete cascade,
  actor_id uuid not null references public.users(id) on delete cascade,
  session_id uuid not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  unique (action_id, session_id)
);
alter table private.approval_grants enable row level security;
revoke all on private.approval_grants from public, anon, authenticated, service_role;

alter function public.approve_action(uuid, uuid, text) set schema private;
revoke all on function private.approve_action(uuid, uuid, text)
  from public, anon, authenticated, service_role;

create function public.issue_approval_grant(p_action_id uuid, p_actor_id uuid, p_session_id uuid)
returns table (grant_id uuid, expires_at timestamptz)
language sql security definer set search_path = '' as $$
  insert into private.approval_grants (action_id, actor_id, session_id, expires_at)
  select id, user_id, p_session_id, clock_timestamp() + interval '60 seconds'
  from public.agent_actions where id = p_action_id and user_id = p_actor_id and status = 'pending'
  on conflict (action_id, session_id) do update
    set id = excluded.id, expires_at = excluded.expires_at
    where approval_grants.consumed_at is null
  returning approval_grants.id, approval_grants.expires_at;
$$;

create function public.approve_action(p_action_id uuid, p_actor_id uuid, p_session_id uuid, p_grant_id uuid)
returns table (status text, invite_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  grant_row private.approval_grants%rowtype;
begin
  select * into grant_row from private.approval_grants
  where id = p_grant_id and action_id = p_action_id and actor_id = p_actor_id
    and session_id = p_session_id for update;
  if not found then
    raise exception 'A fresh approval grant is required' using errcode = '42501';
  end if;

  if grant_row.consumed_at is not null then
    return query select 'noop'::text, i.id from public.invites as i where i.action_id = p_action_id;
    return;
  end if;
  if grant_row.expires_at <= clock_timestamp() then
    raise exception 'Approval grant expired' using errcode = '42501';
  end if;

  return query select * from private.approve_action(p_action_id, p_actor_id, p_grant_id::text);
  update private.approval_grants set consumed_at = clock_timestamp() where id = p_grant_id;
end;
$$;

revoke all on function public.issue_approval_grant(uuid, uuid, uuid),
  public.approve_action(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.issue_approval_grant(uuid, uuid, uuid),
  public.approve_action(uuid, uuid, uuid, uuid) to service_role;
