-- A text that asks an adult about themself (an event for adults): the record it answers for is the
-- adult's own, found or made when they answer.
alter table sms_ask alter column member_id drop not null;
alter table sms_ask add column self boolean not null default false;
