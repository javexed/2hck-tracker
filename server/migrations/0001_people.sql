-- People who can sign in, what each may do, and a log of who changed what.
create table person (
  id serial primary key,
  email text not null unique check (email = lower(email)),
  name text not null,
  role text not null check (role in ('leader', 'parent', 'youth', 'commissioner')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table permission (
  person_id integer not null references person (id) on delete cascade,
  permission text not null check (permission in ('administer', 'basic', 'private', 'money', 'schedule', 'badges', 'messages')),
  primary key (person_id, permission)
);

create table audit (
  id bigserial primary key,
  at timestamptz not null default now(),
  person_id integer references person (id) on delete set null,
  action text not null,
  detail jsonb
);
create index audit_at on audit (at);
