-- The card fee is shown and added to what a family pays by card, so the section receives the whole amount owing.
-- Kept per account, as the rate depends on the Square account. Both zero: the section carries the fee itself.
alter table payment_account add column fee_bp integer not null default 280 check (fee_bp between 0 and 1000);
alter table payment_account add column fee_fixed_cents integer not null default 30 check (fee_fixed_cents between 0 and 500);
-- What the card is charged for a link; cents stays what goes into the member's wallet.
alter table payment_link add column charge_cents integer;
update payment_link set charge_cents = cents;
alter table payment_link alter column charge_cents set not null;
