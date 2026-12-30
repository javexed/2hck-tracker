-- The Group Commissioner and the Group Committee get a roster entry (kind
-- "other", outside the troop's counts), so they can be written to and can
-- answer for events like anyone else.
do $$
declare p record; m integer;
begin
  for p in select id, name from person where role in ('commissioner', 'committee') and member_id is null and email not like '%@test.invalid' loop
    insert into member (first_name, last_name, kind, role)
    values (split_part(btrim(p.name), ' ', 1), btrim(substr(btrim(p.name), length(split_part(btrim(p.name), ' ', 1)) + 1)), 'other', 'other')
    returning id into m;
    update person set member_id = m where id = p.id;
  end loop;
end $$;
