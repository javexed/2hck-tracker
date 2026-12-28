-- Whether a section's youth may suggest events for a Scouter to approve. Beavers and Cubs do not.
alter table section add column youth_suggest boolean not null default false;
update section set youth_suggest = true where key in ('scouts', 'venturers', 'rovers');
