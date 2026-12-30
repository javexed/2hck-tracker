-- A fundraiser's proceeds shared out into wallets: each share is a credit payment that names the fundraiser,
-- so the whole thing can be undone in one step.
create table fundraiser (
  id serial primary key,
  section_id integer not null references section (id),
  name text not null,
  on_day date not null,
  total_cents integer not null check (total_cents > 0),
  recorded_by text not null default '',
  recorded_by_person integer references person (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table payment add column fundraiser_id integer references fundraiser (id) on delete cascade;
create index payment_fundraiser on payment (fundraiser_id) where fundraiser_id is not null;

-- The Group's and each section's papers: minutes, financial statements, plans. The bytes are kept once (file).
create table record (
  id serial primary key,
  section_id integer not null references section (id),
  kind text not null check (kind in ('agenda', 'minutes', 'financial', 'planning', 'resource', 'other')),
  title text not null,
  on_day date not null,
  file_id integer not null references file (id),
  file_name text not null,
  -- committee: the Commissioner, the Committee and those who administer only.
  audience text not null default 'leaders' check (audience in ('leaders', 'committee')),
  added_by text not null default '',
  created_at timestamptz not null default now()
);
create index record_section on record (section_id, on_day desc);

-- What the Group or a section owns: tents, stoves, canoes.
create table equipment (
  id serial primary key,
  section_id integer not null references section (id),
  name text not null,
  quantity integer not null default 1 check (quantity >= 0),
  condition text not null default 'good' check (condition in ('good', 'fair', 'repair', 'retired')),
  location text not null default '',
  notes text not null default '',
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
create index equipment_section on equipment (section_id, name);
