-- A family saying "I have sent the e-transfer": it waits for someone who handles money to say it arrived
-- (which records the payment) or that it did not.
create table etransfer_notice (
  id serial primary key,
  section_id integer not null references section (id),
  member_id integer not null references member (id) on delete cascade,
  cents integer not null check (cents > 0),
  said_by text not null default '',
  said_at timestamptz not null default now(),
  status text not null default 'waiting' check (status in ('waiting', 'received', 'not_received')),
  payment_id integer references payment (id) on delete set null,
  settled_by text not null default '',
  settled_at timestamptz
);
create index etransfer_notice_waiting on etransfer_notice (status) where status = 'waiting';
