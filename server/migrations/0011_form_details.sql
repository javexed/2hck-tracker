-- The rest of the Adventure Application Form: emergency contact, international
-- trips, the two-Scouter confirmation, and what the form said when submitted.
alter table activity_form
  add column emergency_contact text not null default '',
  add column international boolean not null default false,
  add column trip_summary text not null default '',
  add column tour_permit boolean not null default false,
  add column two_scouter boolean not null default false,
  -- The event's details, the troop heading and who was going, as they were when
  -- the form was submitted: what was approved stays on file even if the event changes.
  add column snapshot jsonb;

-- A few facts about the troop that forms are headed with: council, area, group, section.
create table troop_setting (
  key text primary key,
  value text not null default ''
);
