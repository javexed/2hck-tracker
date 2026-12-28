-- Badge progress: requirements signed off (or marked ready for review),
-- badges awarded, and tallies (counts such as service hours or nights
-- camping: "set" entries replace the total, "add" entries add to it).
-- source tells a ScoutsTracker import from what was recorded here: a new
-- import replaces only its own rows, and never what leaders recorded here.

alter table member add column st_person_id bigint;
create index member_st_person on member (st_person_id);

create table requirement_mark (
  member_id integer not null references member (id) on delete cascade,
  requirement_id text not null references requirement (id) on delete cascade,
  state text not null check (state in ('done', 'ready')),
  at timestamptz not null,
  recorded_by text not null default '',
  recorded_by_person integer references person (id) on delete set null,
  notes text not null default '',
  st_outing_id bigint,
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker')),
  primary key (member_id, requirement_id)
);

create table badge_award (
  member_id integer not null references member (id) on delete cascade,
  badge_id text not null references badge (id) on delete cascade,
  at timestamptz not null,
  recorded_by text not null default '',
  recorded_by_person integer references person (id) on delete set null,
  notes text not null default '',
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker')),
  primary key (member_id, badge_id)
);

create table tally_entry (
  id serial primary key,
  member_id integer not null references member (id) on delete cascade,
  requirement_id text not null references requirement (id) on delete cascade,
  kind text not null check (kind in ('set', 'add')),
  amount numeric(10, 2) not null,
  at timestamptz not null,
  recorded_by text not null default '',
  recorded_by_person integer references person (id) on delete set null,
  notes text not null default '',
  st_outing_id bigint,
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker'))
);
create index tally_entry_member on tally_entry (member_id, requirement_id, at);
