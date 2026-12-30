-- The roster: patrols, members (youth, leaders, parents), their email
-- addresses, and which addresses may see which members (a parent their youth).
-- st_id is the record's id in ScoutsTracker, so a second import updates
-- rather than duplicates.

create table patrol (
  id serial primary key,
  st_id bigint unique,
  name text not null unique,
  created_at timestamptz not null default now()
);

create table member (
  id serial primary key,
  st_id bigint unique,
  first_name text not null,
  last_name text not null default '',
  kind text not null check (kind in ('youth', 'leader', 'parent', 'other')),
  role text not null check (role in ('scout', 'troop_leader', 'friend', 'u18_scouter', 'scouter', 'contact_scouter', 'parent', 'other')),
  patrol_id integer references patrol (id) on delete set null,
  status text not null default 'active' check (status in ('active', 'unknown', 'moved_up', 'withdrawn', 'transferred')),
  birthdate date,
  joined_on date,
  left_on date,
  scouting_since date,
  membership_number text,
  photo_consent boolean not null default false,
  -- Phones, addresses, health notes, allergies, diet: encrypted by the server
  -- (AES-256-GCM, key outside the database). Never stored in the clear.
  private_details bytea,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index member_patrol on member (patrol_id);

create table member_email (
  member_id integer not null references member (id) on delete cascade,
  email text not null check (email = lower(email)),
  private boolean not null default false,
  primary key (member_id, email)
);

-- An address that may see a member: a parent their youth, a youth themself.
create table member_viewer (
  member_id integer not null references member (id) on delete cascade,
  email text not null check (email = lower(email)),
  primary key (member_id, email)
);
create index member_viewer_email on member_viewer (email);

-- A signed-in person can be a member of the roster (a leader, say).
alter table person add column member_id integer references member (id) on delete set null;
