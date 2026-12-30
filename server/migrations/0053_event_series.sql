-- An event that repeats is made as separate events that share a series: each keeps its own answers and
-- attendance, and a change can be made to one of them or to it and all that come after.
alter table event add column series_id uuid;
create index event_series on event (series_id) where series_id is not null;
