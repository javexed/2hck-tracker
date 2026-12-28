-- Amazon as a second way to send: email through SES, texts through AWS End
-- User Messaging. IT chooses, per channel, whether Amazon takes it over.
alter table sending_setting drop constraint sending_setting_provider_check;
alter table sending_setting add constraint sending_setting_provider_check check (provider in ('twilio', 'sendgrid', 'amazon'));
