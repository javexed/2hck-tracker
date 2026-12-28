-- A member's wallet: money in that is not a payment by the family, such as a
-- share of a fundraiser, is recorded as a credit.
alter table payment drop constraint payment_method_check;
alter table payment add constraint payment_method_check check (method in ('etransfer', 'cash', 'cheque', 'card', 'credit', 'other'));
