-- What MyScouts (Scouts Canada's register) says about a member's registration, as of the
-- last import from it. The tracker does not edit these; a new import replaces them.
alter table member add column registration_status text;
alter table member add column registration_year text;
alter table member add column renewed_next_year boolean;
alter table member add column registration_seen_on date;

alter table member_qualification drop constraint member_qualification_source_check;
alter table member_qualification add constraint member_qualification_source_check check (source in ('tracker', 'scoutstracker', 'myscouts'));
