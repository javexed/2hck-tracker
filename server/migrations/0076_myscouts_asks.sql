-- A difference with MyScouts is asked about once: what MyScouts said when it was answered is kept, and the
-- question comes back only when MyScouts says something else. Also asked now: a member active here whose
-- registration MyScouts shows as something other than active.
alter table myscouts_decision drop constraint myscouts_decision_kind_check;
alter table myscouts_decision add constraint myscouts_decision_kind_check check (kind in ('tracker_only', 'myscouts_only', 'not_active', 'status'));
alter table myscouts_decision add column answered_as jsonb;
-- When it is asked again: what changed, in words.
alter table myscouts_decision add column changed text not null default '';
