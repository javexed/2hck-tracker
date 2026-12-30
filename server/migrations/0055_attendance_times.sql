-- Sign-in and sign-out: when someone was marked here during an event, and when they were marked gone home.
-- Attendance entered afterwards (or brought in from ScoutsTracker) has neither.
alter table event_attendance add column arrived_at timestamptz;
alter table event_attendance add column left_at timestamptz;
