-- Years-of-service pins handed out: the highest year given to each member, and when.
create table service_pin (
  member_id integer primary key references member (id) on delete cascade,
  years integer not null check (years > 0),
  given_on date not null default current_date,
  given_by text not null default ''
);
