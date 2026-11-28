-- TeamForge AI – 0005: hackathon events, team submissions, judging and results.
--
--   organizer creates a hackathon → teams register → teams submit before the deadline
--   → judges score each submission against the rubric → organizer publishes results
--
-- The phase (upcoming / open / judging / results) is worked out from the dates and
-- results_published_at in the API (lib/hackathon.ts), so nothing has to flip a status column.
-- Every write goes through the API with the service-role key after its checks, like teams (0002).

create table hackathons (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references users(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 120),
  tagline text check (char_length(tagline) <= 200),
  description text check (char_length(description) <= 5000),
  starts_at timestamptz not null,
  submission_deadline timestamptz not null,
  max_team_size int not null default 4 check (max_team_size between 1 and 10),
  tracks text[] not null default '{}',
  -- [{ "key": "impact", "label": "Impact", "weight": 3 }, ...] (checked in the API)
  rubric jsonb not null,
  results_published_at timestamptz,
  created_at timestamptz not null default now(),
  check (submission_deadline > starts_at)
);
create index hackathons_deadline_idx on hackathons (submission_deadline desc);

create table hackathon_judges (
  hackathon_id uuid not null references hackathons(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (hackathon_id, user_id)
);
create index hackathon_judges_user_idx on hackathon_judges (user_id);

-- A team taking part. One registration per team per hackathon.
create table hackathon_registrations (
  hackathon_id uuid not null references hackathons(id) on delete cascade,
  team_id uuid not null references teams(id) on delete cascade,
  track text,
  registered_by uuid references users(id) on delete set null,
  registered_at timestamptz not null default now(),
  primary key (hackathon_id, team_id)
);
create index hackathon_registrations_team_idx on hackathon_registrations (team_id);

-- What a team hands in. Teams can edit it until the deadline.
create table hackathon_submissions (
  id uuid primary key default gen_random_uuid(),
  hackathon_id uuid not null references hackathons(id) on delete cascade,
  team_id uuid not null references teams(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 120),
  summary text not null check (char_length(summary) between 20 and 3000),
  repo_url text check (repo_url ~ '^https?://'),
  demo_url text check (demo_url ~ '^https?://'),
  track text,
  submitted_by uuid references users(id) on delete set null,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (hackathon_id, team_id),
  foreign key (hackathon_id, team_id) references hackathon_registrations (hackathon_id, team_id) on delete cascade
);

-- One row per judge per submission. scores = { "<criterion key>": 1..10 } (checked in the API).
create table hackathon_scores (
  submission_id uuid not null references hackathon_submissions(id) on delete cascade,
  judge_id uuid not null references users(id) on delete cascade,
  scores jsonb not null,
  comment text check (char_length(comment) <= 1000),
  updated_at timestamptz not null default now(),
  primary key (submission_id, judge_id)
);

------------------------------------------------------------
-- Row Level Security
------------------------------------------------------------
alter table hackathons              enable row level security;
alter table hackathon_judges        enable row level security;
alter table hackathon_registrations enable row level security;
alter table hackathon_submissions   enable row level security;
alter table hackathon_scores        enable row level security;

-- Events, judges, registrations and submissions are a public showcase for signed-in users
create policy "read hackathons" on hackathons for select to authenticated using (true);
create policy "read hackathon judges" on hackathon_judges for select to authenticated using (true);
create policy "read registrations" on hackathon_registrations for select to authenticated using (true);
create policy "read submissions" on hackathon_submissions for select to authenticated using (true);

-- Scores stay private: a judge sees their own, the organizer sees all of their event.
-- Teams see totals only, through the API leaderboard once results are published.
create policy "judge or organizer reads scores" on hackathon_scores for select to authenticated
  using (
    judge_id = auth.uid()
    or exists (
      select 1
      from hackathon_submissions s
      join hackathons h on h.id = s.hackathon_id
      where s.id = submission_id and h.organizer_id = auth.uid()
    )
  );

------------------------------------------------------------
-- Grants (Supabase no longer adds them automatically, see 0003)
------------------------------------------------------------
grant select on hackathons, hackathon_judges, hackathon_registrations, hackathon_submissions, hackathon_scores to authenticated;
grant select, insert, update, delete on hackathons, hackathon_judges, hackathon_registrations, hackathon_submissions, hackathon_scores to service_role;
