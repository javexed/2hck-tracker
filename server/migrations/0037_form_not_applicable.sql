-- Checklist items of an activity form that do not apply to the outing (no parent helpers,
-- no knives): marked so instead of ticked, so that a tick always means it was done.
alter table activity_form add column not_applicable text[] not null default '{}';
