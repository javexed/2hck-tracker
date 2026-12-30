-- Events only leaders (and the commissioner and committee) see. Those
-- ScoutsTracker kept from families (its visibility 2) start out that way.
alter table event add column leaders_only boolean not null default false;
update event set leaders_only = true where st_visibility = 2;
