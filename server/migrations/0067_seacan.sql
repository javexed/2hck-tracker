-- The seacan: gear the whole Group shares. An item is put in it by the section that owns it (or added
-- straight to it, owned by the Group); any section takes some out and brings it back.
alter table equipment add column in_seacan boolean not null default false;
create table equipment_loan (
  id serial primary key,
  equipment_id integer not null references equipment (id) on delete cascade,
  section_id integer not null references section (id),
  quantity integer not null check (quantity > 0),
  purpose text not null default '',
  due_on date,
  taken_by text not null default '',
  taken_at timestamptz not null default now(),
  returned_at timestamptz,
  returned_by text not null default '',
  return_note text not null default ''
);
create index equipment_loan_open on equipment_loan (equipment_id) where returned_at is null;
