-- Saved lists of people to write to, and messages kept to start from.
create table member_list (
  id serial primary key,
  name text not null unique,
  created_at timestamptz not null default now()
);
create table member_list_member (
  list_id integer not null references member_list (id) on delete cascade,
  member_id integer not null references member (id) on delete cascade,
  primary key (list_id, member_id)
);
create table message_template (
  id serial primary key,
  name text not null unique,
  subject text not null default '',
  body text not null default '',
  sms_text text not null default '',
  updated_at timestamptz not null default now()
);
