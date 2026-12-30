-- Phone calls as a third way to be reached: an automated call that reads the message aloud.
alter table contact_preference add column voice text not null default 'none' check (voice in ('none', 'urgent', 'all'));
alter table message add column voice_text text not null default '';
alter table message_delivery drop constraint message_delivery_channel_check;
alter table message_delivery add constraint message_delivery_channel_check check (channel in ('email', 'sms', 'voice'));
alter table wire drop constraint wire_channel_check;
alter table wire add constraint wire_channel_check check (channel in ('email', 'sms', 'voice'));
