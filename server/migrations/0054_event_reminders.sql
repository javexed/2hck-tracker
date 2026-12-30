-- Reminders the tracker sends by itself for an event: those who have not answered are asked again
-- a number of days before, and those going are reminded the day before. Each goes out once.
alter table event add column ask_again_days smallint check (ask_again_days between 1 and 14);
alter table event add column remind_going boolean not null default false;
alter table event add column asked_again_at timestamptz;
alter table event add column reminded_at timestamptz;
