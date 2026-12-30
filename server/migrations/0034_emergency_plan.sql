-- The emergency response plan printed for an outing: who gives first aid, the nearest
-- hospital and where to meet. The troop's own logo for printed documents and the site.
alter table event
  add column first_aiders text not null default '',
  add column hospital text not null default '',
  add column meeting_point text not null default '';

create table troop_picture (
  key text primary key,
  image bytea not null,
  image_type text not null,
  updated_at timestamptz not null default now()
);
