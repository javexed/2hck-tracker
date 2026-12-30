-- When a leader said the roll for an event is finished: the attendance card then leaves the home page.
alter table event add column roll_done_at timestamptz;
