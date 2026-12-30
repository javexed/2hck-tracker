-- Who really receives each channel: nobody, the pilot list, or everyone.
-- A channel a provider was already sending starts as "pilot" with an empty
-- list, so nothing goes out until IT names people or opens it to everyone.
create table sending_plan (
  only_row boolean primary key default true check (only_row),
  -- The one provider chosen for both channels; '' until IT has saved the page.
  provider text not null default '' check (provider in ('', 'amazon', 'twilio')),
  email_audience text not null default 'off' check (email_audience in ('off', 'pilot', 'everyone')),
  sms_audience text not null default 'off' check (sms_audience in ('off', 'pilot', 'everyone')),
  email_pilot text[] not null default '{}',
  -- Phone numbers, sealed like every other phone number.
  sms_pilot bytea,
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);
insert into sending_plan (email_audience, sms_audience)
select
  case when exists (select 1 from sending_setting where enabled and secret is not null and (
      (provider = 'amazon' and details->>'useEmail' = 'yes' and coalesce(details->>'fromEmail', '') <> '')
      or (provider = 'sendgrid' and coalesce(details->>'fromEmail', '') <> ''))) then 'pilot' else 'off' end,
  case when exists (select 1 from sending_setting where enabled and secret is not null and (
      (provider = 'amazon' and details->>'useSms' = 'yes' and coalesce(details->>'smsFrom', '') <> '')
      or (provider = 'twilio' and coalesce(details->>'from', '') <> ''))) then 'pilot' else 'off' end;

-- Held: not handed to a provider, because the person is not on the pilot list.
alter table wire drop constraint wire_status_check;
alter table wire add constraint wire_status_check check (status in ('test', 'queued', 'sent', 'failed', 'held'));
