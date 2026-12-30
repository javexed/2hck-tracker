-- The testers' checklist: which steps each tester has tried, and a word on how it went.
create table try_step (
  person_id integer not null references person (id) on delete cascade,
  step text not null,
  note text not null default '',
  done_at timestamptz not null default now(),
  primary key (person_id, step)
);
