-- What an event adds to each youth who came: nights at camp, hikes, service
-- hours. They are written as tally entries marked auto, so that taking
-- attendance again (or changing the event's numbers) replaces only its own.
alter table event add column nights integer not null default 0 check (nights between 0 and 60);
alter table event add column hikes integer not null default 0 check (hikes between 0 and 20);
alter table event add column service_hours numeric(5, 1) not null default 0 check (service_hours between 0 and 200);
alter table tally_entry add column auto boolean not null default false;
create index tally_entry_event on tally_entry (event_id) where event_id is not null;
