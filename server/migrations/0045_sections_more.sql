-- Event suggestions, saved lists of members and badge stock belong to a section too.
-- What is there already is the Scouts'.
alter table event_proposal add column section_id integer not null default 3 references section (id);
create index event_proposal_section on event_proposal (section_id, status);

alter table member_list add column section_id integer not null default 3 references section (id);
alter table member_list drop constraint member_list_name_key;
alter table member_list add constraint member_list_section_name_key unique (section_id, name);

-- Each section keeps its own box of badges.
alter table badge_stock add column section_id integer not null default 3 references section (id);
alter table badge_stock drop constraint badge_stock_pkey;
alter table badge_stock add primary key (badge_id, section_id);
