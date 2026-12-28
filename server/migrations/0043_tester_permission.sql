-- "tester": may use the role switcher while it is switched on, without managing people.
alter table permission drop constraint permission_permission_check;
alter table permission add constraint permission_permission_check check (permission in ('administer', 'basic', 'private', 'money', 'schedule', 'badges', 'messages', 'it', 'tester'));
