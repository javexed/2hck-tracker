-- Messages from leaders to the troop, and how each person wants to be reached.

-- One row per address that has made a choice. Email always goes; texts are a choice,
-- and choosing them is the consent to receive them (consent_at).
create table contact_preference (
  email text primary key check (email = lower(email)),
  sms text not null default 'none' check (sms in ('none', 'urgent', 'all')),
  -- The mobile number, encrypted by the server like other private details.
  phone bytea,
  consent_at timestamptz,
  updated_at timestamptz not null default now()
);

create table message (
  id serial primary key,
  subject text not null,
  body text not null,
  -- The short version sent as a text; empty means no texts.
  sms_text text not null default '',
  urgent boolean not null default false,
  -- Who it was for, as chosen: {"kind":"patrol","patrolId":3}
  audience jsonb not null,
  audience_label text not null,
  sent_by integer references person (id) on delete set null,
  sent_by_name text not null default '',
  created_at timestamptz not null default now()
);

-- What went (or would have gone) to each address.
create table message_delivery (
  id serial primary key,
  message_id integer not null references message (id) on delete cascade,
  channel text not null check (channel in ('email', 'sms')),
  email text not null,
  -- Whom it is about: "Ana X, Ben X" for their parent's address.
  about text not null,
  -- held: sending is not switched on. queued/sent/failed/bounced: once it is.
  status text not null check (status in ('held', 'queued', 'sent', 'failed', 'bounced')),
  detail text not null default '',
  at timestamptz not null default now()
);
create index message_delivery_message on message_delivery (message_id);
