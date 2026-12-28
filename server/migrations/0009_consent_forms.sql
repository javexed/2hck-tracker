-- Parent consent forms: one per youth per event, signed by the family when
-- the event's activity form asks for them. Medical notes and contact
-- numbers are sealed like members' private details.
create table consent_form (
  event_id integer not null references event (id) on delete cascade,
  member_id integer not null references member (id) on delete cascade,
  agreed text[] not null default '{}',       -- CONSENT_STATEMENTS keys
  details bytea not null,                    -- sealed ConsentDetails
  signer_name text not null,
  signer_email text not null default '',
  signed_by_person integer references person (id) on delete set null,
  signed_at timestamptz not null default now(),
  source text not null default 'tracker' check (source in ('tracker', 'scoutstracker')),
  primary key (event_id, member_id)
);
create index consent_form_member on consent_form (member_id);
