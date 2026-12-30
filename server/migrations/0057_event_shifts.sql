-- Shifts: an event can be cut into time slots that people sign up for (a fundraiser table, a service day).
-- A youth who came gets the hours of their own shifts as service hours, when the event says they count.
create table event_shift (
  id serial primary key,
  event_id integer not null references event (id) on delete cascade,
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  wanted integer not null default 0 check (wanted >= 0)
);
create index event_shift_event on event_shift (event_id, starts_at);
create table event_shift_signup (
  shift_id integer not null references event_shift (id) on delete cascade,
  member_id integer not null references member (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (shift_id, member_id)
);
alter table event add column shift_hours_count boolean not null default true;
