-- An event for adults (parents and Scouters, no youth), and whom each place on a sign-up sheet is for.
alter table event add column adults_only boolean not null default false;
alter table event_shift add column audience text not null default 'anyone' check (audience in ('anyone', 'youth', 'adults'));
