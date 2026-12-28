-- An invitation: a message that carries an event's answer links and its calendar file.
alter table message add column invite_event_id integer references event (id) on delete set null;
-- The file an email carried, as the test centre shows it.
alter table wire add column attachment_name text not null default '';
alter table wire add column attachment text not null default '';
