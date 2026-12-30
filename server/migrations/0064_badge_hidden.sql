-- Badges a section has chosen not to show on its list (another section's top award that came over with
-- its records, badges it does not work on). What members already hold is untouched.
create table badge_hidden (
  section_id integer not null references section (id),
  badge_id text not null references badge (id) on delete cascade,
  primary key (section_id, badge_id)
);
