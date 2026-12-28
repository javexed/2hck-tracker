-- A camp's plan: the timetable (blocks by day and time, meals with their
-- menu), who is on which duty each day, and what to bring. Scouts suggest
-- blocks and changes; a leader agrees to them.

create table camp_block (
  id serial primary key,
  event_id integer not null references event (id) on delete cascade,
  day smallint not null check (day between 0 and 30),          -- 0 is the day the event starts
  starts text not null check (starts ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ends text not null default '' check (ends = '' or ends ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  kind text not null default 'activity' check (kind in ('activity', 'meal', 'other')),
  title text not null,
  notes text not null default '',
  lead text not null default '',                               -- who runs it
  menu text not null default '',                               -- a meal: what is eaten
  shopping text not null default '',                           -- a meal: what to buy, one thing a line
  area text not null default '',                               -- a Program Area, or none
  requirement_ids text[] not null default '{}',
  status text not null default 'agreed' check (status in ('agreed', 'suggested')),
  replaces integer references camp_block (id) on delete cascade, -- a suggested change to that block
  by_person integer references person (id) on delete set null,
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index camp_block_event on camp_block (event_id, day, starts);

create table camp_plan (
  event_id integer primary key references event (id) on delete cascade,
  roster jsonb not null default '[]',          -- [{ duty, who: [day 0, day 1, ...] }]
  gear_personal jsonb not null default '[]',   -- what each scout brings
  gear_troop jsonb not null default '[]',      -- [{ item, who, packed }]
  updated_at timestamptz not null default now()
);
