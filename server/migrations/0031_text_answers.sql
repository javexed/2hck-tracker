-- "Is Sam coming?" asked by text and answered by a reply. One question per
-- member; a family with several gets them one at a time, the next after each
-- answer, so a reply always belongs to the question last asked.
create table sms_ask (
  id integer generated always as identity primary key,
  email text not null,
  member_id integer not null references member(id) on delete cascade,
  event_id integer not null references event(id) on delete cascade,
  message_id integer references message(id) on delete set null,
  state text not null default 'waiting' check (state in ('waiting', 'asked', 'answered', 'dropped')),
  answer text check (answer in ('yes', 'no', 'maybe')),
  created_at timestamptz not null default now(),
  asked_at timestamptz,
  answered_at timestamptz
);
create index sms_ask_open on sms_ask (email) where state in ('waiting', 'asked');
-- A text that came in is taken once, whatever the provider delivers twice.
create unique index wire_in_once on wire (provider_id) where direction = 'in' and provider_id <> '';
