-- "studio": may ask the Studio for changes to the tracker and publish them to the real one. Its own tick, so that
-- letting someone test (the role switcher) does not also let them change the tracker everyone uses.
-- Those who manage sign-ins keep the Studio as before.
alter table permission drop constraint permission_permission_check;
alter table permission add constraint permission_permission_check check (permission in ('administer', 'basic', 'private', 'money', 'schedule', 'badges', 'messages', 'it', 'tester', 'senior', 'studio'));
