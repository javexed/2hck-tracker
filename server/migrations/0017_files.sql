-- Files attached to events: kit lists, maps, emergency plans. Kept in the
-- database so that one backup holds everything.
create table file (
  id serial primary key,
  sha256 text not null unique,
  type text not null,
  bytes integer not null,
  data bytea not null,
  created_at timestamptz not null default now()
);
create table event_file (
  event_id integer not null references event (id) on delete cascade,
  file_id integer not null references file (id) on delete cascade,
  name text not null,
  -- leaders: only leaders who see the roster (an emergency plan, say).
  audience text not null default 'everyone' check (audience in ('everyone', 'leaders')),
  added_by text not null default '',
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker')),
  created_at timestamptz not null default now(),
  primary key (event_id, file_id)
);
