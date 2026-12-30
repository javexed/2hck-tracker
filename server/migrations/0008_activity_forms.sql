-- Activity application forms (Scouts Canada's AAF): one per event, filled
-- in by a leader, approved or sent back by the Group Commissioner.
create table activity_form (
  id serial primary key,
  event_id integer not null unique references event (id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'returned')),
  checklist text[] not null default '{}',     -- the items ticked (ACTIVITY_CHECKLIST keys)
  risk text check (risk in ('low', 'medium', 'high')),
  program text not null default '',
  transportation text not null default '',
  leader_in_charge integer references member (id) on delete set null,
  needs_consent boolean not null default false,
  submitted_at timestamptz,
  submitted_by text not null default '',
  submitted_by_person integer references person (id) on delete set null,
  decided_at timestamptz,
  decided_by text not null default '',
  decided_by_person integer references person (id) on delete set null,
  decision_note text not null default '',
  st_form_id bigint unique,
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker')),
  updated_at timestamptz not null default now()
);
