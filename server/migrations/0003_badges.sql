-- The badge catalogue: Canadian Path badges, OAS stages, awards, permits,
-- and the troop's own project badges. Ids are ScoutsTracker's (campingskills3,
-- campingskills3.6) so recorded progress can refer to them unchanged.

create table badge (
  id text primary key,
  name text not null,
  short_name text not null,
  type text not null,              -- Staged (OAS), Personal, Progression, Award, Linking, Sustainability, Seasonal, Permit, Strip, SDG Project, Other
  category text not null default '',
  oas_skill text,                  -- 'Camping Skills' for campingskills3
  oas_stage integer check (oas_stage between 1 and 9),
  troop_made boolean not null default false,
  awardable boolean not null default true,
  -- Which requirements complete the badge: '1&2&(3|4)', codes of its requirements.
  logic text not null default '',
  purpose text not null default '',
  notes text not null default '',
  resources text not null default '',
  sdgs text[] not null default '{}',
  image bytea,
  image_type text,
  retired boolean not null default false,
  updated_at timestamptz not null default now()
);
create index badge_oas on badge (oas_skill, oas_stage) where oas_skill is not null;

create table requirement (
  id text primary key,
  badge_id text not null references badge (id) on delete cascade,
  code text not null,               -- '6', 'A1', 'A1a'
  position integer not null,
  text text not null,               -- the requirement as written (light markup)
  detail text not null default '',  -- guidance for leaders, after <detail>
  synopsis text not null default '',
  counts boolean not null default true,   -- false: a heading or a note, nothing to complete
  sub_logic text not null default '',     -- done when these are: 'requirement:x.1a&requirement:x.1b'
  auto_logic text not null default '',    -- completes itself: 'tally:emergencyskills7.4-3'
  areas text[] not null default '{}',
  follows text[] not null default '{}',   -- the same skill's requirements in the stage before
  unique (badge_id, code)
);
create index requirement_badge on requirement (badge_id, position);
