-- Guests: an event says whether guests may come (and what one costs).
alter table event add column guests_allowed boolean not null default false;
update event set guests_allowed = true
  where cost_guest_cents > 0 or exists (select 1 from event_signup s where s.event_id = event.id and s.guests > 0);

-- A date to remember (a deadline, an important date): nobody answers or attends.
-- This replaces going by the kind's name.
alter table event add column no_attendance boolean not null default false;
update event set no_attendance = true, signups_open = false where kind in ('Birthday', 'Deadline', 'Important Date');

-- Birthdays come from members' birth dates now: an imported birthday event
-- goes when a member with that birth date is named in it.
delete from event e
  where e.kind = 'Birthday'
    and not exists (select 1 from event_signup s where s.event_id = e.id)
    and not exists (select 1 from event_attendance a where a.event_id = e.id)
    and exists (select 1 from member m where m.birthdate is not null
      and to_char(m.birthdate, 'MM-DD') = to_char((e.starts_at at time zone 'America/Toronto')::date, 'MM-DD')
      and e.title ilike '%' || m.first_name || '%');

-- Every leader's job needs the roster: those permissions carry "basic" with them.
insert into permission (person_id, permission)
  select distinct p.person_id, 'basic' from permission p
  where p.permission in ('private', 'money', 'schedule', 'badges', 'messages')
    and not exists (select 1 from permission b where b.person_id = p.person_id and b.permission = 'basic');
