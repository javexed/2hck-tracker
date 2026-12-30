-- "How to reach me": whether the tracker's own event reminders come by email and text, by email only, or not at all.
alter table contact_preference add column reminders text not null default 'on' check (reminders in ('on', 'email', 'off'));
