-- A scout says "I did this" (claimed); a parent confirms it (ready); a leader signs it off (done).
alter table requirement_mark drop constraint requirement_mark_state_check;
alter table requirement_mark add constraint requirement_mark_state_check check (state in ('done', 'ready', 'claimed'));

-- Families write to the Scouter team; leaders with "messages" answer. Never one-to-one:
-- every such leader sees every conversation, and a scout's parents see the scout's.
create table thread (
  id serial primary key,
  subject text not null,
  started_by integer references person (id) on delete set null,
  started_by_name text not null,
  started_by_email text not null,
  -- The scout who wrote it, when a youth did: their parents see it too.
  member_id integer references member (id) on delete set null,
  -- waiting: the family is waiting for the team. answered: the team wrote last. closed: done.
  status text not null default 'waiting' check (status in ('waiting', 'answered', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table thread_message (
  id serial primary key,
  thread_id integer not null references thread (id) on delete cascade,
  from_team boolean not null,
  person_id integer references person (id) on delete set null,
  author text not null,
  body text not null,
  at timestamptz not null default now()
);
create index thread_message_thread on thread_message (thread_id);
