-- The group's sections. Until now everything belonged to the one troop; from
-- here a member, a small group, an event and a badge each say which section
-- they are for. Existing records all become Scouts, except the Commissioner
-- and the Committee, who go to the Group.
--
-- A member is one person, who moves from section to section: member.section_id
-- is where they are now, member_section keeps each stay (and its ScoutsTracker
-- id, so a second import updates rather than duplicates). A Scouter in two
-- sections at once has two current stays.
create table section (
  id integer primary key,
  key text not null unique,
  name text not null,            -- 'Cubs'
  unit text not null,            -- 'Pack'
  youth text not null,           -- 'Cub'
  small_group text not null,     -- 'Lair'
  position integer not null
);
insert into section (id, key, name, unit, youth, small_group, position) values
  (1, 'beavers', 'Beavers', 'Colony', 'Beaver', 'Lodge', 1),
  (2, 'cubs', 'Cubs', 'Pack', 'Cub', 'Lair', 2),
  (3, 'scouts', 'Scouts', 'Troop', 'Scout', 'Patrol', 3),
  (4, 'venturers', 'Venturers', 'Company', 'Venturer', 'Team', 4),
  (5, 'rovers', 'Rovers', 'Crew', 'Rover', 'Team', 5),
  (6, 'group', 'Group', 'Group Committee', 'Member', 'Team', 6);

alter table patrol add column section_id integer not null default 3 references section (id);
alter table patrol drop constraint patrol_name_key;
alter table patrol add constraint patrol_section_name_key unique (section_id, name);

alter table member add column section_id integer not null default 3 references section (id);
create index member_section_now on member (section_id);
update member set section_id = 6 where st_id is null and kind = 'other' and id in (select member_id from person where role in ('commissioner', 'committee') and member_id is not null);

create table member_section (
  id serial primary key,
  member_id integer not null references member (id) on delete cascade,
  section_id integer not null references section (id),
  st_id bigint unique,
  role text not null,
  status text not null default 'active' check (status in ('active', 'unknown', 'moved_up', 'withdrawn', 'transferred')),
  patrol_id integer references patrol (id) on delete set null,
  joined_on date,
  left_on date
);
create index member_section_member on member_section (member_id);
create index member_section_section on member_section (section_id, status);
insert into member_section (member_id, section_id, st_id, role, status, patrol_id, joined_on, left_on)
  select id, section_id, st_id, role, status, patrol_id, joined_on, left_on from member;

-- An event is run by one section (none: by the group) and shows on the calendar of each section in "sections".
alter table event add column section_id integer default 3 references section (id);
alter table event add column sections integer[] not null default '{3}';
create index event_sections on event using gin (sections);

-- Which sections a badge is for; a badge shared by all (Outdoor Adventure Skills) lists each.
alter table badge add column sections integer[] not null default '{3}';

-- An event shared between sections has a different ScoutsTracker id in each section's copy: those other ids, so
-- payments, forms and files that name one of them find the event.
create table event_st_alias (
  st_id bigint primary key,
  event_id integer not null references event (id) on delete cascade
);
