-- Phone notifications (web push), quiet hours and a daily digest.
-- One email a day in place of each message, for those who ask; quiet hours (9 p.m. to 7 a.m.) are on unless switched off.
alter table contact_preference add column digest boolean not null default false, add column quiet boolean not null default true;
-- A queued message that waits: for the morning after quiet hours, or for the day's digest.
alter table wire add column not_before timestamptz, add column digest boolean not null default false;
-- The server's own key pair for push (made on first use); the private half is sealed.
create table push_key (
  only_one boolean primary key default true check (only_one),
  public_key text not null,
  secret bytea not null
);
-- A browser or installed app that takes notifications for a sign-in. Its keys are sealed.
create table push_subscription (
  id serial primary key,
  email text not null,
  endpoint text not null unique,
  keys bytea not null,
  device text not null default '',
  created_at timestamptz not null default now()
);
create index push_subscription_email on push_subscription (email);
create table push_queue (
  id serial primary key,
  email text not null,
  title text not null,
  body text not null default '',
  url text not null default '/',
  not_before timestamptz,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'test')),
  error text not null default '',
  at timestamptz not null default now()
);
create index push_queue_waiting on push_queue (status) where status = 'queued';
