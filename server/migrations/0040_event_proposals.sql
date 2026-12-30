-- An event a scout suggests, with its plan. It is on nobody's calendar until
-- a leader who runs the calendar approves it; then it becomes an event.

create table event_proposal (
  id serial primary key,
  by_person integer references person (id) on delete set null,
  by_name text not null default '',
  title text not null,
  kind text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz,
  location text not null default '',
  why text not null default '',
  cost_youth_cents integer not null default 0,
  bring text not null default '',                 -- what to bring, one thing a line
  leads text not null default '',                 -- who leads which part
  timetable jsonb not null default '[]',          -- [{ day, starts, title }]
  areas text[] not null default '{}',
  requirement_ids text[] not null default '{}',
  status text not null default 'waiting' check (status in ('waiting', 'returned', 'approved', 'declined')),
  note text not null default '',                  -- what the leader said
  decided_by text not null default '',
  decided_at timestamptz,
  event_id integer references event (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index event_proposal_status on event_proposal (status);
