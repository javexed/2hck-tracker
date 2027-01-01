-- An event for several sections: what it costs may differ by section, and a place on its sign-up sheet may be
-- for one of them only.
create table event_section_cost (
  event_id integer not null references event(id) on delete cascade,
  section_id integer not null references section(id),
  youth_cents integer not null default 0,
  leader_cents integer not null default 0,
  primary key (event_id, section_id)
);
alter table event_shift add column section_id integer references section(id);
