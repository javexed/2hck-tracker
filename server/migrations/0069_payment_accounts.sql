-- How each section takes money: its own Square account (card payments through a link Square hosts) and
-- its own e-transfer address. The Square token is sealed like the other provider secrets.
create table payment_account (
  section_id integer primary key references section (id),
  square_on boolean not null default false,
  square_env text not null default 'production' check (square_env in ('production', 'sandbox')),
  square_token bytea,
  square_location text not null default '',
  etransfer_email text not null default '',
  etransfer_note text not null default '',
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
-- A card payment asked for: the link Square made, until it is paid (then it points at the payment recorded) or given up.
create table payment_link (
  id serial primary key,
  section_id integer not null references section (id),
  member_id integer not null references member (id) on delete cascade,
  cents integer not null check (cents > 0),
  square_link_id text not null,
  square_order_id text not null,
  url text not null,
  status text not null default 'open' check (status in ('open', 'paid', 'cancelled')),
  payment_id integer references payment (id) on delete set null,
  fee_cents integer not null default 0,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  checked_at timestamptz
);
create index payment_link_open on payment_link (status) where status = 'open';
