-- Leaders' notes on a member, and a member's photo. Both sealed like the private details.
create table member_note (
  id serial primary key,
  member_id integer not null references member (id) on delete cascade,
  body bytea not null,
  by_name text not null default '',
  by_person integer references person (id) on delete set null,
  at timestamptz not null default now(),
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker'))
);
create index member_note_member on member_note (member_id);
alter table member add column photo bytea;
