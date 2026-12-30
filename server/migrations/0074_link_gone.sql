-- A payment link that was replaced by a newer one is still looked at, in case its page was left open and paid.
-- gone: Square has said it can no longer be paid, so there is nothing more to look for.
alter table payment_link add column gone boolean not null default false;
