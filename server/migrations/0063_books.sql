-- The books: money in and out for each section (and the Group), a budget by category for each Scouting
-- year, receipts kept as files, and lines brought in from a bank's CSV file.
create table ledger_entry (
  id serial primary key,
  section_id integer not null references section (id),
  on_day date not null,
  kind text not null check (kind in ('in', 'out')),
  cents integer not null check (cents > 0),
  category text not null default '',
  description text not null default '',
  event_id integer references event (id) on delete set null,
  file_id integer references file (id),
  file_name text not null default '',
  -- A line from the bank: what marks it, so that the same line is not brought in twice.
  bank_ref text,
  reconciled boolean not null default false,
  -- A Scouter's own spending, handed in with its receipt; settled once they have been paid back.
  claimed_by_person integer references person (id) on delete set null,
  claimed_by text not null default '',
  settled boolean not null default true,
  added_by text not null default '',
  created_at timestamptz not null default now()
);
create index ledger_entry_section on ledger_entry (section_id, on_day);
create unique index ledger_entry_bank on ledger_entry (section_id, bank_ref) where bank_ref is not null;
create table budget_line (
  section_id integer not null references section (id),
  year text not null,
  kind text not null check (kind in ('in', 'out')),
  category text not null,
  cents integer not null check (cents >= 0),
  primary key (section_id, year, kind, category)
);
