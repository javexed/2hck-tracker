-- Group Committee: a sign-in that sees what the Group Commissioner sees and may approve activity forms too.
alter table person drop constraint person_role_check;
alter table person add constraint person_role_check check (role in ('leader', 'parent', 'youth', 'commissioner', 'committee'));
