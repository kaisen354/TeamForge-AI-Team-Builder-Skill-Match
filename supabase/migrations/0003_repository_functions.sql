create function public.find_matches(p_team_id uuid, p_limit integer default 10)
returns table (user_id uuid, full_name text, score numeric, covered_skills text[],
  overlap_minutes integer, has_domain_experience boolean, why text)
language sql stable security invoker set search_path = '' as $$
  with target as (
    select project.id as project_id, project.owner_id, project.domain, project.required_skills
    from public.teams as team join public.projects as project on project.id = team.project_id
    where team.id = p_team_id
  ), roster as (
    select owner_id as id from target where owner_id is not null
    union
    select member.user_id from public.team_members as member
    where member.team_id = p_team_id and exists (select 1 from target)
  ), needed as (
    select unnest(required_skills) as skill_id from target
    union
    select requirement.skill_id from target
    join public.project_roles as role on role.project_id = target.project_id and role.is_open
    join public.role_skills as requirement on requirement.role_id = role.id
  ), gaps as (
    select skill.id, skill.name from needed
    join public.skills as skill on skill.id = needed.skill_id
    where not exists (
      select 1 from public.user_skills as owned join roster on roster.id = owned.user_id
      where owned.skill_id = skill.id
    )
  ), windows as (
    select slot.user_id, range_agg(numrange(
      slot.day_of_week * 86400 + extract(epoch from slot.start_time),
      slot.day_of_week * 86400 + extract(epoch from slot.end_time), '[)'
    )) as hours
    from public.availability as slot
    where slot.day_of_week is not null and slot.start_time < slot.end_time
    group by slot.user_id
  ), team_hours as (
    select coalesce(range_agg(period), '{}'::nummultirange) as hours
    from roster join windows on windows.user_id = roster.id
    cross join lateral unnest(windows.hours) as period
  ), inputs as (
    select candidate.id, candidate.full_name,
      array(select gaps.name from gaps join public.user_skills as offered on offered.skill_id = gaps.id
        where offered.user_id = candidate.id order by gaps.name) as covered,
      coalesce(overlap.seconds, 0) as overlap_seconds,
      coalesce(duration.seconds, 0) as team_seconds,
      exists (select 1 from public.projects as past
        where past.owner_id = candidate.id and past.domain = target.domain) as domain_experience
    from target cross join public.users as candidate cross join team_hours
    left join windows as available on available.user_id = candidate.id
    cross join lateral (select sum(upper(period) - lower(period)) as seconds
      from unnest(team_hours.hours * coalesce(available.hours, '{}'::nummultirange)) as period) as overlap
    cross join lateral (select sum(upper(period) - lower(period)) as seconds
      from unnest(team_hours.hours) as period) as duration
    where candidate.id not in (select id from roster)
      and candidate.id <> (select auth.uid())
  )
  select inputs.id, inputs.full_name,
    round(coalesce(50.0 * cardinality(covered) / nullif((select count(*) from gaps), 0), 0)
      + coalesce(30.0 * overlap_seconds / nullif(team_seconds, 0), 0)
      + case when domain_experience then 20 else 0 end, 2) as score,
    covered, floor(overlap_seconds / 60)::integer, domain_experience,
    concat('Covers ', coalesce(nullif(array_to_string(covered, ', '), ''), 'no missing skills'),
      '; ', floor(overlap_seconds / 60), ' min availability overlap',
      case when domain_experience then '; owns a project in the same domain' else '' end)
  from inputs order by score desc, inputs.id
  limit least(greatest(p_limit, 1), 50);
$$;
revoke all on function public.find_matches(uuid, integer) from public, anon, authenticated;
grant execute on function public.find_matches(uuid, integer) to authenticated;

create function public.create_project_team(p_project_id uuid, p_actor_id uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  new_team uuid;
begin
  if p_name is null or length(trim(p_name)) not between 1 and 120 then
    raise exception 'Invalid team name' using errcode = '22023';
  end if;
  insert into public.teams (project_id, name)
  select id, trim(p_name) from public.projects where id = p_project_id and owner_id = p_actor_id
  returning id into new_team;
  if not found then raise exception 'Project unavailable' using errcode = '42501'; end if;
  insert into public.team_members (team_id, user_id, role) values (new_team, p_actor_id, 'owner');
  return new_team;
end;
$$;

create function public.approve_action(p_action_id uuid, p_actor_id uuid, p_idempotency_key text)
returns table (status text, invite_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  action public.agent_actions%rowtype;
  team uuid;
  recipient uuid;
  new_invite uuid;
begin
  if p_idempotency_key is null or length(trim(p_idempotency_key)) not between 1 and 128 then
    raise exception 'Invalid idempotency key' using errcode = '22023';
  end if;

  select * into action from public.agent_actions
  where id = p_action_id and user_id = p_actor_id for update;
  if not found then
    raise exception 'Action unavailable' using errcode = '42501';
  end if;
  if action.status = 'approved' then
    return query select 'noop'::text, invite.id from public.invites as invite
      where invite.action_id = action.id;
    if not found then raise exception 'Approved action has no invite' using errcode = '22023'; end if;
    return;
  end if;
  if action.status is distinct from 'pending' or action.type <> 'send_invite' then
    raise exception 'Action cannot be approved' using errcode = '22023';
  end if;

  team := (action.payload ->> 'teamId')::uuid;
  recipient := (action.payload ->> 'recipientId')::uuid;
  perform 1 from public.teams as t join public.projects as p on p.id = t.project_id
    where t.id = team and p.owner_id = p_actor_id for share of t, p;
  if not found then
    raise exception 'Team unavailable' using errcode = '42501';
  end if;
  if exists (select 1 from public.team_members where team_id = team and user_id = recipient) then
    raise exception 'Recipient is already a member' using errcode = '22023';
  end if;

  insert into public.invites (action_id, team_id, sender_id, recipient_id, body, idempotency_key)
  values (action.id, team, p_actor_id, recipient, action.payload ->> 'body', p_idempotency_key)
  returning id into new_invite;
  insert into public.notification_outbox (invite_id) values (new_invite);
  update public.agent_actions set status = 'approved' where id = action.id;
  return query select 'approved'::text, new_invite;
end;
$$;

create function public.issue_team_nonce(p_team_id uuid, p_actor_id uuid)
returns table (nonce uuid, expires_at timestamptz)
language sql security definer set search_path = '' as $$
  insert into public.invite_nonces (team_id, expires_at)
  select team.id, now() + interval '10 minutes' from public.teams as team
  join public.projects as project on project.id = team.project_id
  where team.id = p_team_id and project.owner_id = p_actor_id
  returning invite_nonces.nonce, invite_nonces.expires_at;
$$;

create function public.join_team(p_nonce uuid, p_user_id uuid)
returns table (team_id uuid, user_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  target_team uuid;
begin
  update public.invite_nonces as link set redeemed_at = clock_timestamp()
  where link.nonce = p_nonce and link.redeemed_at is null and link.expires_at > clock_timestamp()
  returning link.team_id into target_team;
  if not found then
    raise exception 'QR invite is unavailable' using errcode = '22023';
  end if;

  insert into public.team_members (team_id, user_id) values (target_team, p_user_id);
  return query select target_team, p_user_id;
end;
$$;

-- Save each proposal and its trace in one transaction.
create function public.record_invite_proposal(p_actor_id uuid, p_team_id uuid, p_recipient_id uuid,
  p_body text, p_reason text, p_trace jsonb)
returns table (action_id uuid, status text, reason text)
language plpgsql security definer set search_path = '' as $$
declare
  new_action uuid;
begin
  perform 1 from public.teams as team join public.projects as project on project.id = team.project_id
    where team.id = p_team_id and project.owner_id = p_actor_id;
  if not found then raise exception 'Team unavailable' using errcode = '42501'; end if;
  if p_recipient_id is null or p_recipient_id = p_actor_id
    or not exists (select 1 from public.users where id = p_recipient_id)
    or exists (select 1 from public.team_members where team_id = p_team_id and user_id = p_recipient_id)
    or p_body is null or length(trim(p_body)) not between 1 and 4000
    or p_reason is null or length(trim(p_reason)) not between 1 and 4000 then
    raise exception 'Invalid invitation proposal' using errcode = '22023';
  end if;

  insert into public.agent_actions (user_id, type, payload, reason, status)
  values (p_actor_id, 'send_invite', jsonb_build_object('teamId', p_team_id,
    'recipientId', p_recipient_id, 'body', p_body), p_reason, 'pending')
  returning id into new_action;
  insert into public.agent_traces (action_id, details) values (new_action, p_trace);
  return query select new_action, 'pending'::text, p_reason;
end;
$$;

revoke all on function public.approve_action(uuid, uuid, text), public.issue_team_nonce(uuid, uuid),
  public.join_team(uuid, uuid), public.record_invite_proposal(uuid, uuid, uuid, text, text, jsonb),
  public.create_project_team(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.approve_action(uuid, uuid, text), public.issue_team_nonce(uuid, uuid),
  public.join_team(uuid, uuid), public.record_invite_proposal(uuid, uuid, uuid, text, text, jsonb),
  public.create_project_team(uuid, uuid, text)
  to service_role;
