-- Incidents: what happened at an event or a meeting, recorded by a leader and
-- read by the Group Commissioner or the committee, who mark it reviewed.
create table incident (
  id integer generated always as identity primary key,
  happened_on date not null,
  event_id integer references event (id) on delete set null,
  kind text not null default 'other' check (kind in ('injury', 'illness', 'near_miss', 'behaviour', 'property', 'other')),
  title text not null,
  what text not null,
  action text not null default '',
  reported_by text not null,
  reported_by_person integer references person (id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text not null default '',
  review_note text not null default ''
);
