-- The sign-up sheet takes slots with no time ("bring a tarp", "drive three scouts") beside shifts,
-- and a short note from whoever signs up ("I can bring two").
alter table event_shift alter column starts_at drop not null, alter column ends_at drop not null;
alter table event_shift add constraint event_shift_times check ((starts_at is null) = (ends_at is null));
alter table event_shift_signup add column note text not null default '';
