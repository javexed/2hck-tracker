-- Leaders come in two levels: a Scouter, with what IT setup chooses for them, and a Senior Scouter, with
-- everything a leader has. Everyone who is a leader today stays as they are: senior.
alter table permission drop constraint permission_permission_check;
alter table permission add constraint permission_permission_check check (permission in ('administer', 'basic', 'private', 'money', 'schedule', 'badges', 'messages', 'it', 'tester', 'senior'));
insert into permission (person_id, permission) select id, 'senior' from person where role = 'leader' on conflict do nothing;
