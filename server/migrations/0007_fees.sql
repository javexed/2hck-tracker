-- Fees, tracked by hand: what each event costs a member, and the payments
-- and refunds leaders record (e-Transfer, cash, cheque, card). No money
-- moves through the tracker.

-- Guests a member brings (parent participation) pay this each.
alter table event add column cost_guest_cents integer not null default 0;

-- A different price for one member at one event (0 waives it).
create table event_cost_override (
  event_id integer not null references event (id) on delete cascade,
  member_id integer not null references member (id) on delete cascade,
  cents integer not null check (cents >= 0),
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker')),
  primary key (event_id, member_id)
);

create table payment (
  id serial primary key,
  member_id integer not null references member (id) on delete cascade,
  event_id integer references event (id) on delete set null,
  cents integer not null check (cents <> 0),   -- negative: a refund
  method text not null check (method in ('etransfer', 'cash', 'cheque', 'card', 'other')),
  deposit boolean not null default false,      -- a down payment
  on_day date not null,
  notes text not null default '',
  recorded_by text not null default '',
  recorded_by_person integer references person (id) on delete set null,
  st_transaction_id bigint unique,
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker')),
  created_at timestamptz not null default now()
);
create index payment_member on payment (member_id);
create index payment_event on payment (event_id);
