-- How risky an event is, as the Scouter planning it judges: green (a usual meeting or low-risk
-- activity), yellow (more risk: water, climbing, tools, travel), red (high risk: an expedition,
-- remote or overnight in hard conditions). Empty: not said (everything from before this).
alter table event add column risk_tier text not null default '' check (risk_tier in ('', 'green', 'yellow', 'red'));
