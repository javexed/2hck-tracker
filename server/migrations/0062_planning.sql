-- Planning tools: a task board and campfire programmes for each section, and activity ideas shared by the group.
create table task (
  id serial primary key,
  section_id integer not null references section (id),
  title text not null,
  notes text not null default '',
  who text not null default '',
  due_on date,
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  event_id integer references event (id) on delete set null,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index task_section on task (section_id, status);
create table campfire (
  id serial primary key,
  section_id integer not null references section (id),
  title text not null,
  event_id integer references event (id) on delete set null,
  held_on date,
  notes text not null default '',
  items jsonb not null default '[]',
  created_by text not null default '',
  updated_at timestamptz not null default now()
);
create table activity_idea (
  id serial primary key,
  title text not null,
  description text not null default '',
  area text not null default '',
  minutes integer,
  place text not null default 'either' check (place in ('indoor', 'outdoor', 'either')),
  materials text not null default '',
  added_by text not null default '',
  starter boolean not null default false,
  created_at timestamptz not null default now()
);
insert into activity_idea (title, description, area, minutes, place, materials, added_by, starter) values
  ('Knot relay', 'Teams race to tie a named knot, one member at a time. Each knot is checked before the next person goes.', 'outdoors', 20, 'either', 'A length of rope for each team', 'Starter idea', true),
  ('Compass course', 'Set a short course of bearings and paces that ends back at the start. Pairs walk it and see how close they finish.', 'outdoors', 40, 'outdoor', 'Compasses, markers, course cards', 'Starter idea', true),
  ('Shelter in ten minutes', 'Each small group builds a shelter for one person from a tarp and cord, then tests it with a watering can.', 'outdoors', 30, 'outdoor', 'Tarps, cord, pegs', 'Starter idea', true),
  ('Leave no trace sweep', 'Walk a familiar site and find everything that does not belong. Talk about what each thing does to the place.', 'outdoors', 30, 'outdoor', 'Gloves, bags', 'Starter idea', true),
  ('Night sky spotting', 'Find north by the stars, then three constellations. Works best away from lights with a clear sky.', 'outdoors', 30, 'outdoor', 'Star chart, red torches', 'Starter idea', true),
  ('Youth-run meeting', 'A small group plans and runs the whole meeting: opening, one game, one skill, closing. Scouters only keep time.', 'leadership', 90, 'either', 'A planning sheet', 'Starter idea', true),
  ('Teach one thing', 'Each youth teaches a five-minute skill to two others, then they swap. Finish by saying what made a good teacher.', 'leadership', 40, 'either', '', 'Starter idea', true),
  ('Silent line-up', 'Line up by birthday, then by shoe size, without speaking. Talk after about who led and how.', 'leadership', 10, 'either', '', 'Starter idea', true),
  ('Menu and budget', 'Small groups plan a camp menu for a set budget, then price it from flyers or a shop visit.', 'leadership', 45, 'indoor', 'Flyers, paper, calculators', 'Starter idea', true),
  ('Circuit of six', 'Six stations, two minutes each: skipping, wall sit, shuttle run, plank, step-ups, balance. Record a personal best.', 'active', 30, 'either', 'Cones, skipping ropes, a timer', 'Starter idea', true),
  ('First aid scenarios', 'Pairs meet a made-up casualty at each station and decide what to do first. A Scouter with first aid debriefs each one.', 'active', 45, 'either', 'First aid kit, scenario cards', 'Starter idea', true),
  ('Cook one pot', 'Each small group cooks a one-pot meal on a stove, from washing hands to washing up.', 'active', 75, 'outdoor', 'Stoves, pots, food, wash basins', 'Starter idea', true),
  ('Capture the flag', 'Two teams, two flags, one field. Add a rule each round that the youth choose.', 'active', 30, 'outdoor', 'Two flags, boundary markers', 'Starter idea', true),
  ('Service hour', 'An hour of work for someone else: a park clean-up, sorting at a food bank, clearing a neighbour''s path.', 'citizenship', 60, 'outdoor', 'Depends on the job', 'Starter idea', true),
  ('Meet a helper', 'Invite someone who serves the community to say what they do and answer questions the youth wrote beforehand.', 'citizenship', 40, 'indoor', '', 'Starter idea', true),
  ('Map our neighbourhood', 'Draw the area around the meeting place from memory, then walk it and correct the map.', 'citizenship', 50, 'either', 'Paper, pencils, clipboards', 'Starter idea', true),
  ('Campfire skit workshop', 'Small groups write and rehearse a two-minute skit, then perform at the next campfire.', 'creative', 40, 'either', '', 'Starter idea', true),
  ('Camp gadget build', 'Lash together something useful for camp: a wash stand, a tripod, a gateway. Photograph it for the log.', 'creative', 60, 'outdoor', 'Poles, cord', 'Starter idea', true),
  ('Photo story', 'Tell the story of an outing in six photos and six sentences.', 'creative', 30, 'either', 'A phone or camera for each group', 'Starter idea', true),
  ('Reflection walk', 'Walk in silence for ten minutes, then share one thing noticed and one thing each is thankful for.', 'beliefs', 25, 'outdoor', '', 'Starter idea', true),
  ('What would you do?', 'Read a short dilemma, stand along a line to show your answer, and explain why. Nobody is wrong for where they stand.', 'beliefs', 25, 'either', 'Dilemma cards', 'Starter idea', true);
