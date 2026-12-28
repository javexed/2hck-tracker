-- Phone calls were dropped (2026-12-26). The columns of 0023 stay, unused;
-- nobody is left marked as wanting calls, and calls still waiting are closed.
update contact_preference set voice = 'none' where voice <> 'none';
update wire set status = 'failed', error = 'Phone calls are no longer placed.' where channel = 'voice' and status = 'queued';
update sending_setting set details = details - 'voiceEnabled' - 'voice' - 'voiceName' - 'voiceCallback' where provider = 'twilio';
