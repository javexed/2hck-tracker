-- The fuller emergency response plan, after the group's own: how to get out and where to
-- gather, who drives in an emergency, the equipment in use, and the risks with their handling.
alter table event
  add column evacuation text not null default '',
  add column emergency_driver text not null default '',
  add column equipment text not null default '',
  add column risks jsonb not null default '[]';
