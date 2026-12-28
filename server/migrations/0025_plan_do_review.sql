-- Plan, Do, Review. Plan: the Program Areas an event serves, who led the
-- planning, and what it is for. Review: the troop's own (a leader types it
-- after the debrief) and each scout's who came.
alter table event add column areas text[] not null default '{}'
  check (areas <@ array['outdoors', 'leadership', 'active', 'citizenship', 'creative', 'beliefs']::text[]);
alter table event add column led_by text not null default '' check (led_by in ('', 'youth', 'shared', 'scouter'));
alter table event add column lead text not null default '';
alter table event add column aims text not null default '';
alter table event add column review text not null default '';
alter table event add column review_by text not null default '';
alter table event add column review_at timestamptz;

create table event_review (
  event_id integer not null references event (id) on delete cascade,
  member_id integer not null references member (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  went_well text not null default '',
  change text not null default '',
  at timestamptz not null default now(),
  recorded_by text not null default '',
  primary key (event_id, member_id)
);

-- A starting point for what is already on the calendar, to be corrected by hand.
update event set areas = array['outdoors'] where kind in ('Camp', 'Paddle Expedition')
  or exists (select 1 from requirement r join badge b on b.id = r.badge_id where r.id = any (event.requirement_ids) and b.oas_skill is not null);
update event set areas = areas || array['citizenship'] where kind = 'Community Service';
update event set areas = areas || array['leadership'] where kind in ('Training', 'Planning');
