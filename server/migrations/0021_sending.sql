-- Real sending: text messages through Twilio, email through Twilio SendGrid,
-- set up in the tracker by someone with the "it" permission.
alter table permission drop constraint permission_permission_check;
alter table permission add constraint permission_permission_check check (permission in ('administer', 'basic', 'private', 'money', 'schedule', 'badges', 'messages', 'it'));

-- One row per provider. The secret (auth token, API key) is sealed with DATA_KEY and never read back out.
create table sending_setting (
  provider text primary key check (provider in ('twilio', 'sendgrid')),
  details jsonb not null default '{}',
  secret bytea,
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

-- What became of each email and text. test: the test centre only. queued: waiting for the sender.
alter table wire add column status text not null default 'test' check (status in ('test', 'queued', 'sent', 'failed'));
alter table wire add column provider_id text not null default '';
alter table wire add column error text not null default '';
alter table wire add column attempts integer not null default 0;
create index wire_queued on wire (id) where status = 'queued';
