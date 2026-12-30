-- Which section's ScoutsTracker copy a sign-up, an attendance or a price came from. A person can be in
-- two sections, and a shared event is in each one's copy: importing one section again must leave the
-- other's rows alone. What is there already came from the Scouts' copy.
alter table event_signup add column st_section integer references section (id);
alter table event_attendance add column st_section integer references section (id);
alter table event_cost_override add column st_section integer references section (id);
update event_signup set st_section = 3 where source = 'scoutstracker';
update event_attendance set st_section = 3 where source = 'scoutstracker';
update event_cost_override set st_section = 3 where source = 'scoutstracker';
