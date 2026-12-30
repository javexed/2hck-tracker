-- The waiting list: children who have asked for a place in a section and do not have one yet.
-- How to reach the family is kept sealed, like a member's private details.
create table waitlist (
  id serial primary key,
  section_id integer not null references section (id),
  first_name text not null,
  last_name text not null default '',
  birthdate date,
  contact bytea,
  notes text not null default '',
  asked_on date not null default current_date,
  status text not null default 'waiting' check (status in ('waiting', 'offered', 'joined')),
  member_id integer references member (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index waitlist_section on waitlist (section_id, asked_on);
-- The size of uniform shirt a member wears, for ordering.
alter table member add column uniform_size text not null default '';
