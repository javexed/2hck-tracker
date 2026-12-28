-- The badge box: what is on hand, and which awarded badges have been handed out.
alter table badge_award add column presented_on date;
alter table badge_award add column presented_by text not null default '';

-- ScoutsTracker did not record handing out. Awards from before this Scouting year are
-- taken as handed out; this year's are left for a leader to tick off.
update badge_award set presented_on = (at at time zone 'America/Toronto')::date, presented_by = 'assumed at the move from ScoutsTracker'
  where source = 'scoutstracker' and at < '2026-09-01';

create table badge_stock (
  badge_id text primary key references badge (id) on delete cascade,
  on_hand integer not null default 0 check (on_hand >= 0),
  -- Keep at least this many: counted into what to order.
  minimum integer not null default 0 check (minimum >= 0),
  updated_at timestamptz not null default now()
);
