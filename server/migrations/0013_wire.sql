-- Every email and text handed to the outside, and every one that came in, in full.
-- In test mode (MESSAGING=test) nothing leaves the tracker: this is where they are read,
-- and where a reply can be made up to see what the tracker does with it.
create table wire (
  id serial primary key,
  direction text not null check (direction in ('out', 'in')),
  channel text not null check (channel in ('email', 'sms')),
  -- The person, by address. A text's number is looked up from their contact choice.
  email text not null,
  about text not null default '',
  subject text not null default '',
  body text not null,
  message_id integer references message (id) on delete cascade,
  thread_id integer references thread (id) on delete cascade,
  reply_to integer references wire (id) on delete set null,
  at timestamptz not null default now()
);
create index wire_at on wire (at desc);

-- test: written to the test centre only.
alter table message_delivery drop constraint message_delivery_status_check;
alter table message_delivery add constraint message_delivery_status_check check (status in ('held', 'test', 'queued', 'sent', 'failed', 'bounced'));
