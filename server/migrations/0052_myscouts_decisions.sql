-- Differences between MyScouts and the tracker that a person has to settle, kept from one import to
-- the next. An answer of "leave as it is" is remembered, so the same difference is not asked again.
create table myscouts_decision (
  id serial primary key,
  -- tracker_only: active here, not on MyScouts' list. myscouts_only: on its list, not found here.
  -- not_active: on its list, but not active in that section here.
  kind text not null check (kind in ('tracker_only', 'myscouts_only', 'not_active')),
  key text not null unique,
  member_id integer references member (id) on delete cascade,
  section_id integer references section (id),
  name text not null,
  -- What MyScouts says, for someone to be added from: first and last name, number, whether a youth.
  detail jsonb not null default '{}',
  decided text check (decided in ('done', 'left')),
  decided_by text not null default '',
  decided_at timestamptz,
  seen_at timestamptz not null default now()
);
