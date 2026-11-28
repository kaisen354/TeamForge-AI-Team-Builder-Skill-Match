-- Keep the initial tables and separate private device data from public profiles.
create table public.push_tokens (
  token text primary key check (length(token) between 1 and 512),
  user_id uuid not null references public.users(id) on delete cascade
);

insert into public.push_tokens (token, user_id)
select distinct on (push_token) push_token, id from public.users
where length(push_token) between 1 and 512
order by push_token, created_at desc nulls last, id;
alter table public.users drop column push_token;

create table public.agent_traces (
  id bigint generated always as identity primary key,
  action_id uuid not null references public.agent_actions(id) on delete cascade,
  details jsonb not null,
  created_at timestamptz not null default now()
);

create table public.invite_nonces (
  nonce uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  expires_at timestamptz not null,
  redeemed_at timestamptz
);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  action_id uuid not null unique references public.agent_actions(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  sender_id uuid not null references public.users(id) on delete cascade,
  recipient_id uuid not null references public.users(id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 4000),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (sender_id, idempotency_key),
  check (sender_id <> recipient_id)
);

create table public.notification_outbox (
  invite_id uuid primary key references public.invites(id) on delete cascade,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);

create table public.project_roles (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 120),
  is_open boolean not null default true
);

create table public.role_skills (
  role_id uuid references public.project_roles(id) on delete cascade,
  skill_id integer references public.skills(id) on delete cascade,
  primary key (role_id, skill_id)
);

alter table public.skills enable row level security;
alter table public.user_skills enable row level security;
alter table public.availability enable row level security;
alter table public.projects enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.messages enable row level security;
alter table public.push_tokens enable row level security;
alter table public.agent_traces enable row level security;
alter table public.invite_nonces enable row level security;
alter table public.invites enable row level security;
alter table public.notification_outbox enable row level security;
alter table public.project_roles enable row level security;
alter table public.role_skills enable row level security;

revoke all on public.users, public.skills, public.user_skills, public.availability,
  public.projects, public.teams, public.team_members, public.messages, public.agent_actions,
  public.push_tokens, public.agent_traces, public.invite_nonces, public.invites,
  public.notification_outbox, public.project_roles, public.role_skills from public, anon, authenticated;
grant all on public.users, public.skills, public.user_skills, public.availability,
  public.projects, public.teams, public.team_members, public.messages, public.agent_actions,
  public.push_tokens, public.agent_traces, public.invite_nonces, public.invites,
  public.notification_outbox, public.project_roles, public.role_skills to service_role;
grant usage on sequence public.agent_traces_id_seq to service_role;
grant usage on sequence public.availability_id_seq to authenticated;

drop policy "profiles are viewable by all" on public.users;
drop policy "users edit own profile" on public.users;
drop policy "users see own agent actions" on public.agent_actions;

grant select (id, full_name, bio, avatar_url, college, created_at),
  update (full_name, bio, avatar_url, college) on public.users to authenticated;
grant select on public.skills, public.teams, public.team_members, public.messages,
  public.agent_actions, public.agent_traces, public.invites to authenticated;
-- Legacy join codes must never be exposed to clients, including team members.
revoke select on public.teams from authenticated;
grant select (id, project_id, name, created_at) on public.teams to authenticated;
grant select (id, owner_id, title, description, domain, required_skills, created_at),
  insert (owner_id, title, description, domain, required_skills),
  update (title, description, domain, required_skills), delete on public.projects to authenticated;
grant select, insert, update, delete on public.user_skills, public.availability,
  public.push_tokens, public.project_roles, public.role_skills to authenticated;

create policy profiles_read on public.users for select to authenticated using (true);
create policy profiles_update on public.users for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy skills_read on public.skills for select to authenticated using (true);
create policy user_skills_read on public.user_skills for select to authenticated using (true);
create policy user_skills_manage on public.user_skills for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy availability_read on public.availability for select to authenticated using (true);
create policy availability_manage on public.availability for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy projects_read on public.projects for select to authenticated using (true);
create policy projects_manage on public.projects for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy project_roles_read on public.project_roles for select to authenticated using (true);
create policy project_roles_manage on public.project_roles for all to authenticated using (
  exists (select 1 from public.projects where id = project_id and owner_id = (select auth.uid()))
) with check (
  exists (select 1 from public.projects where id = project_id and owner_id = (select auth.uid()))
);
create policy role_skills_read on public.role_skills for select to authenticated using (true);
create policy role_skills_manage on public.role_skills for all to authenticated using (
  exists (select 1 from public.project_roles as role join public.projects as project
    on project.id = role.project_id where role.id = role_id and project.owner_id = (select auth.uid()))
) with check (
  exists (select 1 from public.project_roles as role join public.projects as project
    on project.id = role.project_id where role.id = role_id and project.owner_id = (select auth.uid()))
);
create policy messages_read on public.messages for select to authenticated
  using ((select auth.uid()) in (sender_id, receiver_id));
create policy actions_read on public.agent_actions for select to authenticated
  using (user_id = (select auth.uid()));
create policy traces_read on public.agent_traces for select to authenticated using (
  exists (select 1 from public.agent_actions as action
    where action.id = action_id and action.user_id = (select auth.uid()))
);
create policy invites_read on public.invites for select to authenticated
  using ((select auth.uid()) in (sender_id, recipient_id));
create policy push_tokens_manage on public.push_tokens for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Resolve membership without RLS recursion between teams and team_members.
create schema if not exists private;
grant usage on schema private to authenticated;
create function private.can_read_team(p_team_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.teams as team
    left join public.projects as project on project.id = team.project_id
    left join public.team_members as member on member.team_id = team.id
      and member.user_id = (select auth.uid())
    where team.id = p_team_id
      and (member.user_id is not null or project.owner_id = (select auth.uid()))
  );
$$;
revoke all on function private.can_read_team(uuid) from public, anon, authenticated;
grant execute on function private.can_read_team(uuid) to authenticated;
create policy teams_read on public.teams for select to authenticated
  using (private.can_read_team(id));
create policy team_members_read on public.team_members for select to authenticated
  using (private.can_read_team(team_id));

create function private.create_user_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (id, full_name)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), 'Student'))
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function private.create_user_profile() from public, anon, authenticated;
create trigger create_teamforge_profile after insert on auth.users
  for each row execute function private.create_user_profile();
insert into public.users (id, full_name)
select id, coalesce(nullif(trim(raw_user_meta_data ->> 'full_name'), ''), 'Student')
from auth.users on conflict (id) do nothing;

insert into storage.buckets (id, name, public) values ('avatars', 'avatars', false)
on conflict (id) do nothing;
create policy avatars_read on storage.objects for select to authenticated
  using (bucket_id = 'avatars');
create policy avatars_manage on storage.objects for all to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create index projects_feed_idx on public.projects (created_at desc nulls last, id desc);
create index projects_domain_idx on public.projects (domain);
create index projects_required_skills_idx on public.projects using gin (required_skills);
create index projects_owner_idx on public.projects (owner_id);
create index project_roles_project_idx on public.project_roles (project_id);
create index role_skills_skill_idx on public.role_skills (skill_id);
create index user_skills_skill_idx on public.user_skills (skill_id, user_id);
create index availability_user_idx on public.availability (user_id);
create index teams_project_idx on public.teams (project_id);
create index team_members_user_idx on public.team_members (user_id, team_id);
create index agent_actions_user_created_idx on public.agent_actions (user_id, created_at desc);
create index agent_traces_action_idx on public.agent_traces (action_id);
create index push_tokens_user_idx on public.push_tokens (user_id);

alter table public.availability add constraint availability_valid_slot check (
  user_id is not null and day_of_week is not null and start_time is not null
  and end_time is not null and start_time < end_time
) not valid;
