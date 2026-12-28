-- Other addresses a person signs in with: the same person, the same access.
create table person_alias (
  email text primary key,
  person_id integer not null references person (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index person_alias_person on person_alias (person_id);
