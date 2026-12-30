-- Who sleeps where and who rides with whom, on the camp plan.
alter table camp_plan
  add column tents jsonb not null default '[]',   -- [{ name, who: [names] }]
  add column rides jsonb not null default '[]';   -- [{ driver, seats, who: [names], note }]
