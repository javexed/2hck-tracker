-- Where an outing is on the map: the pin a leader sets, from which the hospitals near it
-- and the way there by road are worked out. It prints on the emergency response plan.
alter table event
  add column pin_lat double precision,
  add column pin_lon double precision;
