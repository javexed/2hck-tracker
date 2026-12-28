-- The hospital chosen on the map and the way to it by road, kept so the plan's PDF can draw them.
alter table event add column route jsonb;
