-- Events: meetings, camps, service days. Sign-ups (yes, no, maybe) and who
-- was there. st_* keep ScoutsTracker's own values beside our reading of them.

create table event (
  id serial primary key,
  st_id bigint unique,
  title text not null,
  kind text not null default '',            -- Meeting, Camp, Community Service, ... (ScoutsTracker's labels)
  starts_at timestamptz not null,
  ends_at timestamptz,
  all_day boolean not null default false,
  location text not null default '',
  status text not null default 'scheduled' check (status in ('scheduled', 'tentative', 'cancelled')),
  description text not null default '',     -- for everyone signed in
  leader_notes text not null default '',    -- for leaders who see the roster
  cost_youth_cents integer not null default 0,
  cost_leader_cents integer not null default 0,
  signups_open boolean not null default false,
  requirement_ids text[] not null default '{}',   -- requirements this event works toward
  st_visibility integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index event_starts on event (starts_at);

create table event_signup (
  event_id integer not null references event (id) on delete cascade,
  member_id integer not null references member (id) on delete cascade,
  answer text not null check (answer in ('yes', 'no', 'maybe')),
  st_status integer,
  at timestamptz not null default now(),
  guests integer not null default 0,
  recorded_by text not null default '',
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker')),
  primary key (event_id, member_id)
);
create index event_signup_member on event_signup (member_id);

create table event_attendance (
  event_id integer not null references event (id) on delete cascade,
  member_id integer not null references member (id) on delete cascade,
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker')),
  primary key (event_id, member_id)
);
create index event_attendance_member on event_attendance (member_id);
