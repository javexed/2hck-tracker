-- MyScouts sign-ins kept for the daily update. The user name and password are sealed with the data key;
-- nothing here can be read without it.
create table myscouts_login (
  id serial primary key,
  secret bytea not null,
  saved_by text not null,
  saved_at timestamptz not null default now(),
  last_run_at timestamptz,
  last_ok boolean,
  last_says text not null default '',
  -- MyScouts refused the sign-in: not tried again until it is saved anew, so the account is not locked.
  paused boolean not null default false
);
