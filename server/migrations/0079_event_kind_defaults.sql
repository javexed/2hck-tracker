-- The badge work a type of event usually covers in a section: filled in on a new event of that type.
create table event_kind_default (
  section_id integer not null references section(id),
  kind text not null,
  requirement_ids text[] not null default '{}',
  primary key (section_id, kind)
);
