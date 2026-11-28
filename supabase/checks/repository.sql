-- Run with psql -v ON_ERROR_STOP=1 against a development database after migrating.
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('10000000-0000-0000-0000-000000000001', 'repo-owner@example.test', '{"full_name":"Owner"}'),
  ('10000000-0000-0000-0000-000000000002', 'repo-candidate@example.test', '{"full_name":"Candidate"}'),
  ('10000000-0000-0000-0000-000000000003', 'repo-outsider@example.test', '{"full_name":"Outsider"}');

insert into public.skills (id, name) values (2147483600, 'Repository test skill');
insert into public.projects (id, owner_id, title, required_skills) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
    'Repository test project', '{2147483600}');
insert into public.user_skills (user_id, skill_id, level) values
  ('10000000-0000-0000-0000-000000000002', 2147483600, 5);
insert into public.availability (user_id, day_of_week, start_time, end_time) values
  ('10000000-0000-0000-0000-000000000001', 1, '18:00', '21:00'),
  ('10000000-0000-0000-0000-000000000002', 1, '19:00', '21:00'),
  ('10000000-0000-0000-0000-000000000002', 1, '18:00', '20:00');

set local role service_role;
select public.create_project_team('20000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001', 'Repository test team');
reset role;
select set_config('teamforge.test_team', (select id::text from public.teams
  where project_id = '20000000-0000-0000-0000-000000000001'), true);

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);
do $$
declare
  candidate record;
begin
  update public.users set bio = 'Denied edit' where id = '10000000-0000-0000-0000-000000000002';
  if found then raise exception 'Cross-account edit succeeded'; end if;
  update public.users set bio = 'Allowed edit' where id = '10000000-0000-0000-0000-000000000001';
  if not found then raise exception 'Owner could not edit profile'; end if;
  select * into candidate from public.find_matches(current_setting('teamforge.test_team')::uuid, 1);
  if candidate.user_id is distinct from '10000000-0000-0000-0000-000000000002'::uuid
    or candidate.score is distinct from 80::numeric or candidate.overlap_minutes is distinct from 180 then
    raise exception 'Unexpected match: %', candidate;
  end if;
  if has_function_privilege(current_user, 'public.approve_action(uuid,uuid,uuid,uuid)', 'execute') then
    raise exception 'Authenticated role can invoke privileged approval';
  end if;
  perform set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000003', true);
  if exists (select 1 from public.find_matches(current_setting('teamforge.test_team')::uuid, 1)) then
    raise exception 'Outsider can run team matches';
  end if;
end;
$$;

set local role service_role;
do $$
declare
  team uuid := current_setting('teamforge.test_team')::uuid;
  actor uuid := '10000000-0000-0000-0000-000000000001';
  recipient uuid := '10000000-0000-0000-0000-000000000002';
  outsider uuid := '10000000-0000-0000-0000-000000000003';
  proposal uuid;
  second_proposal uuid;
  token uuid;
  grant_id_value uuid;
  session_id_value uuid := '30000000-0000-0000-0000-000000000001';
  other_session uuid := '30000000-0000-0000-0000-000000000002';
  first_result record;
  retry_result record;
begin
  select action_id into strict proposal
  from public.record_invite_proposal(actor, team, recipient, 'Join our team', 'Covers the gap', '{}');
  if exists (select 1 from public.invites where action_id = proposal) then
    raise exception 'Proposal produced an invite before approval';
  end if;
  select grant_id into strict grant_id_value from public.issue_approval_grant(proposal, actor, session_id_value);
  begin
    perform public.approve_action(proposal, outsider, session_id_value, grant_id_value);
    raise exception 'An outsider approved the action';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.approve_action(proposal, actor, other_session, grant_id_value);
    raise exception 'Approval grant worked in another session';
  exception when insufficient_privilege then null;
  end;
  select * into strict first_result from public.approve_action(proposal, actor, session_id_value, grant_id_value);
  select * into strict retry_result from public.approve_action(proposal, actor, session_id_value, grant_id_value);
  if first_result.status <> 'approved' or retry_result.status <> 'noop'
    or first_result.invite_id is distinct from retry_result.invite_id
    or (select count(*) from public.notification_outbox where invite_id = first_result.invite_id) <> 1 then
    raise exception 'Approval did not produce one invite and one notification job';
  end if;
  select action_id into strict second_proposal
  from public.record_invite_proposal(actor, team, outsider, 'Another invitation', 'Another role', '{}');
  begin
    perform public.approve_action(second_proposal, actor, session_id_value, grant_id_value);
    raise exception 'A second action accepted the consumed grant';
  exception when insufficient_privilege then null;
  end;
  select grant_id into strict grant_id_value from public.issue_approval_grant(second_proposal, actor, session_id_value);
  perform set_config('teamforge.expiring_action', second_proposal::text, true);
  perform set_config('teamforge.expiring_grant', grant_id_value::text, true);
  select nonce into strict token from public.issue_team_nonce(team, actor);
  perform public.join_team(token, recipient);
  begin
    perform public.join_team(token, outsider);
    raise exception 'QR nonce was accepted twice';
  exception when invalid_parameter_value then null;
  end;
end;
$$;

reset role;
update private.approval_grants set expires_at = clock_timestamp() - interval '1 second'
where id = current_setting('teamforge.expiring_grant')::uuid;
set local role service_role;
do $$
begin
  begin
    perform public.approve_action(current_setting('teamforge.expiring_action')::uuid,
      '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
      current_setting('teamforge.expiring_grant')::uuid);
    raise exception 'An expired grant was accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;

rollback;
