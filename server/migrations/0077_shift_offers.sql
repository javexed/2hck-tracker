-- A sign-up sheet where families say every place they could take and a Scouter sets the schedule.
-- offered: the family said they could; assigned: they are on it; told: what they were last told.
alter table event add column shifts_decided boolean not null default false, add column shifts_published_at timestamptz;
alter table event_shift_signup add column offered boolean not null default false, add column assigned boolean not null default true, add column told boolean not null default false;
