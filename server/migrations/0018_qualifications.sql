-- What leaders and helpers hold: first aid, police record check, Wood Badge…
create table qualification (
  id serial primary key,
  st_id text unique,
  name text not null,
  short text not null default '',
  category text not null default '',
  -- How many years it lasts; 0: it does not run out.
  term_years integer not null default 0 check (term_years between 0 and 20),
  -- Screening: every active Scouter should hold it.
  required boolean not null default false,
  retired boolean not null default false
);
create table member_qualification (
  member_id integer not null references member (id) on delete cascade,
  qualification_id integer not null references qualification (id) on delete cascade,
  expires_on date,
  notes text not null default '',
  updated_by text not null default '',
  updated_at timestamptz not null default now(),
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker')),
  primary key (member_id, qualification_id)
);
