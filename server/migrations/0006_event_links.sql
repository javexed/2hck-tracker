-- Sign-offs and tally entries recorded for an event (bulk sign-off after a
-- meeting) point at it; imported ones keep pointing through st_outing_id.
alter table requirement_mark add column event_id integer references event (id) on delete set null;
alter table tally_entry add column event_id integer references event (id) on delete set null;
