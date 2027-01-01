import { Kysely, PostgresDialect, sql, type Generated, type ColumnType } from 'kysely'
import pg from 'pg'

// Dates stay as 'YYYY-MM-DD' text: a birthday is a day, not a moment in a time zone.
pg.types.setTypeParser(1082, (value: string) => value)

export interface PersonTable {
  id: Generated<number>
  email: string
  name: string
  role: 'leader' | 'parent' | 'youth' | 'commissioner' | 'committee'
  active: Generated<boolean>
  created_at: ColumnType<Date, never, never>
  member_id: number | null
}
export interface PermissionTable {
  person_id: number
  permission: string
}
export interface AuditTable {
  id: Generated<number>
  at: ColumnType<Date, never, never>
  person_id: number | null
  action: string
  detail: unknown
}
export interface PatrolTable {
  id: Generated<number>
  st_id: string | null
  name: string
  section_id: Generated<number>
  created_at: ColumnType<Date, never, never>
}
export interface SectionTable { id: number; key: string; name: string; unit: string; youth: string; small_group: string; youth_suggest: Generated<boolean>; position: number }
export interface MemberSectionTable {
  id: Generated<number>
  member_id: number
  section_id: number
  st_id: string | null
  role: string
  status: Generated<'active' | 'unknown' | 'moved_up' | 'withdrawn' | 'transferred'>
  patrol_id: number | null
  joined_on: ColumnType<string | null, string | null, string | null>
  left_on: ColumnType<string | null, string | null, string | null>
}
export interface MemberTable {
  id: Generated<number>
  st_id: string | null
  first_name: string
  last_name: Generated<string>
  kind: 'youth' | 'leader' | 'parent' | 'other'
  role: 'scout' | 'troop_leader' | 'friend' | 'u18_scouter' | 'scouter' | 'contact_scouter' | 'parent' | 'other'
  patrol_id: number | null
  status: Generated<'active' | 'unknown' | 'moved_up' | 'withdrawn' | 'transferred'>
  birthdate: ColumnType<string | null, string | null, string | null>
  joined_on: ColumnType<string | null, string | null, string | null>
  left_on: ColumnType<string | null, string | null, string | null>
  scouting_since: ColumnType<string | null, string | null, string | null>
  membership_number: string | null
  photo_consent: Generated<boolean>
  private_details: Buffer | null
  photo: Generated<Buffer | null>
  st_person_id: string | null
  section_id: Generated<number>
  uniform_size: Generated<string>
  registration_status: string | null
  registration_year: string | null
  renewed_next_year: boolean | null
  registration_seen_on: ColumnType<string | null, string | null | undefined, string | null>
  created_at: ColumnType<Date, never, never>
  updated_at: ColumnType<Date, never, Date>
}
export interface PushKeyTable { only_one: Generated<boolean>; public_key: string; secret: Buffer }
export interface PushSubscriptionTable { id: Generated<number>; email: string; endpoint: string; keys: Buffer; device: Generated<string>; created_at: Generated<Date> }
export interface PushQueueTable {
  id: Generated<number>
  email: string
  title: string
  body: Generated<string>
  url: Generated<string>
  not_before: Generated<Date | null>
  status: Generated<'queued' | 'sent' | 'failed' | 'test'>
  error: Generated<string>
  at: Generated<Date>
}
export interface TaskTable {
  id: Generated<number>; section_id: number; title: string; notes: Generated<string>; who: Generated<string>
  due_on: ColumnType<string | null, string | null | undefined, string | null>
  status: Generated<'todo' | 'doing' | 'done'>; event_id: number | null; created_by: Generated<string>; created_at: Generated<Date>; done_at: Generated<Date | null>
}
export interface CampfireTable {
  id: Generated<number>; section_id: number; title: string; event_id: number | null
  held_on: ColumnType<string | null, string | null | undefined, string | null>
  notes: Generated<string>; items: ColumnType<unknown, string, string>; created_by: Generated<string>; updated_at: Generated<Date>
}
export interface ActivityIdeaTable {
  id: Generated<number>; title: string; description: Generated<string>; area: Generated<string>; minutes: number | null
  place: Generated<'indoor' | 'outdoor' | 'either'>; materials: Generated<string>; added_by: Generated<string>; starter: Generated<boolean>; created_at: Generated<Date>
}
export interface BadgeHiddenTable { section_id: number; badge_id: string }
export interface LedgerEntryTable {
  id: Generated<number>; section_id: number; on_day: string; kind: 'in' | 'out'; cents: number; category: Generated<string>; description: Generated<string>
  event_id: number | null; file_id: Generated<number | null>; file_name: Generated<string>; bank_ref: Generated<string | null>; reconciled: Generated<boolean>
  claimed_by_person: Generated<number | null>; claimed_by: Generated<string>; settled: Generated<boolean>; added_by: Generated<string>; created_at: Generated<Date>
}
export interface BudgetLineTable { section_id: number; year: string; kind: 'in' | 'out'; category: string; cents: number }
export interface ServicePinTable { member_id: number; years: number; given_on: ColumnType<string, string | undefined, string>; given_by: Generated<string> }
export interface MyScoutsLoginTable {
  id: Generated<number>
  secret: Buffer
  saved_by: string
  saved_at: Generated<Date>
  last_run_at: Date | null
  last_ok: boolean | null
  last_says: Generated<string>
  paused: Generated<boolean>
}
export interface WaitlistTable {
  id: Generated<number>
  section_id: number
  first_name: string
  last_name: Generated<string>
  birthdate: ColumnType<string | null, string | null | undefined, string | null>
  contact: Buffer | null
  notes: Generated<string>
  asked_on: ColumnType<string, string | undefined, string>
  status: Generated<'waiting' | 'offered' | 'joined'>
  member_id: number | null
  updated_at: Generated<Date>
}
export interface MemberEmailTable {
  member_id: number
  email: string
  private: Generated<boolean>
}
export interface MemberViewerTable {
  member_id: number
  email: string
}
export interface BadgeTable {
  id: string
  name: string
  short_name: string
  type: string
  category: Generated<string>
  oas_skill: string | null
  oas_stage: number | null
  troop_made: Generated<boolean>
  awardable: Generated<boolean>
  logic: Generated<string>
  purpose: Generated<string>
  notes: Generated<string>
  resources: Generated<string>
  sdgs: Generated<string[]>
  image: Buffer | null
  image_type: string | null
  retired: Generated<boolean>
  sections: Generated<number[]>
  updated_at: ColumnType<Date, never, Date>
}
export interface RequirementTable {
  id: string
  badge_id: string
  code: string
  position: number
  text: string
  detail: Generated<string>
  synopsis: Generated<string>
  counts: Generated<boolean>
  sub_logic: Generated<string>
  auto_logic: Generated<string>
  areas: Generated<string[]>
  follows: Generated<string[]>
}
type Source = 'tracker' | 'scoutstracker'
export interface RequirementMarkTable {
  member_id: number
  requirement_id: string
  state: 'done' | 'ready' | 'claimed'
  at: Date
  recorded_by: Generated<string>
  recorded_by_person: number | null
  notes: Generated<string>
  st_outing_id: string | null
  event_id: Generated<number | null>
  source: Generated<Source>
}
export interface BadgeAwardTable {
  member_id: number
  badge_id: string
  at: Date
  recorded_by: Generated<string>
  recorded_by_person: number | null
  notes: Generated<string>
  source: Generated<Source>
  presented_on: ColumnType<string | null, string | null | undefined, string | null>
  presented_by: Generated<string>
}
export interface FileTable {
  id: Generated<number>
  sha256: string
  type: string
  bytes: number
  data: Buffer
  created_at: Generated<Date>
}
export interface EventFileTable {
  event_id: number
  file_id: number
  name: string
  audience: Generated<'everyone' | 'leaders'>
  added_by: Generated<string>
  source: Generated<'tracker' | 'scoutstracker'>
  created_at: Generated<Date>
}
export interface QualificationTable {
  id: Generated<number>
  st_id: string | null
  name: string
  short: Generated<string>
  category: Generated<string>
  term_years: Generated<number>
  required: Generated<boolean>
  retired: Generated<boolean>
}
export interface MemberQualificationTable {
  member_id: number
  qualification_id: number
  expires_on: ColumnType<string | null, string | null | undefined, string | null>
  notes: Generated<string>
  updated_by: Generated<string>
  updated_at: Generated<Date>
  source: Generated<'tracker' | 'scoutstracker' | 'myscouts'>
}
export interface MyScoutsDecisionTable {
  id: Generated<number>
  kind: 'tracker_only' | 'myscouts_only' | 'not_active' | 'status'
  key: string
  member_id: number | null
  section_id: number | null
  name: string
  detail: ColumnType<Record<string, unknown>, string | undefined, string>
  decided: 'done' | 'left' | null
  decided_by: Generated<string>
  decided_at: Date | null
  /** What MyScouts said when this was answered. */
  answered_as: ColumnType<Record<string, unknown> | null, string | null | undefined, string | null>
  changed: Generated<string>
  seen_at: Generated<Date>
}
export interface MemberListTable { id: Generated<number>; section_id: Generated<number>; name: string; created_at: Generated<Date> }
export interface MemberListMemberTable { list_id: number; member_id: number }
export interface MessageTemplateTable { id: Generated<number>; name: string; subject: Generated<string>; body: Generated<string>; sms_text: Generated<string>; updated_at: Generated<Date> }
export interface MemberNoteTable {
  id: Generated<number>
  member_id: number
  body: Buffer
  by_name: Generated<string>
  by_person: number | null
  at: Generated<Date>
  source: Generated<'tracker' | 'scoutstracker'>
}
export interface BadgeStockTable {
  section_id: Generated<number>
  badge_id: string
  on_hand: Generated<number>
  minimum: Generated<number>
  updated_at: Generated<Date>
}
export interface TallyEntryTable {
  id: Generated<number>
  member_id: number
  requirement_id: string
  kind: 'set' | 'add'
  amount: ColumnType<string, number | string, number | string>
  at: Date
  recorded_by: Generated<string>
  recorded_by_person: number | null
  notes: Generated<string>
  st_outing_id: string | null
  source: Generated<Source>
  event_id: Generated<number | null>
  auto: Generated<boolean>
}
export interface EventTable {
  id: Generated<number>
  st_id: string | null
  title: string
  kind: Generated<string>
  starts_at: Date
  ends_at: Date | null
  all_day: Generated<boolean>
  location: Generated<string>
  status: Generated<'scheduled' | 'tentative' | 'cancelled'>
  description: Generated<string>
  leader_notes: Generated<string>
  cost_youth_cents: Generated<number>
  cost_leader_cents: Generated<number>
  cost_guest_cents: Generated<number>
  signups_open: Generated<boolean>
  requirement_ids: Generated<string[]>
  leaders_only: Generated<boolean>
  /** For adults: parents and Scouters answer for themselves; youth do not see it. */
  adults_only: Generated<boolean>
  first_aiders: Generated<string>
  hospital: Generated<string>
  meeting_point: Generated<string>
  pin_lat: number | null
  pin_lon: number | null
  route: ColumnType<{ name: string; lat: number; lon: number; line: [number, number][] } | null, string | null | undefined, string | null>
  evacuation: Generated<string>
  emergency_driver: Generated<string>
  equipment: Generated<string>
  risks: ColumnType<{ risk: string; plan: string; lead: string }[], string | undefined, string>
  guests_allowed: Generated<boolean>
  no_attendance: Generated<boolean>
  risk_tier: Generated<'' | 'green' | 'yellow' | 'red'>
  series_id: string | null
  shift_hours_count: Generated<boolean>
  shifts_decided: Generated<boolean>
  shifts_published_at: Date | null
  ask_again_days: ColumnType<number | null, number | null | undefined, number | null>
  remind_going: Generated<boolean>
  asked_again_at: ColumnType<Date | null, Date | null | undefined, Date | null>
  reminded_at: ColumnType<Date | null, Date | null | undefined, Date | null>
  roll_done_at: ColumnType<Date | null, Date | null | undefined, Date | null>
  areas: Generated<string[]>
  led_by: Generated<'' | 'youth' | 'shared' | 'scouter'>
  lead: Generated<string>
  aims: Generated<string>
  review: Generated<string>
  review_by: Generated<string>
  review_at: Date | null | undefined
  nights: Generated<number>
  hikes: Generated<number>
  service_hours: ColumnType<string, number | undefined, number>
  st_visibility: number | null
  section_id: Generated<number | null>
  sections: Generated<number[]>
  created_at: ColumnType<Date, never, never>
  updated_at: ColumnType<Date, never, Date>
}
export interface EventReviewTable {
  event_id: number
  member_id: number
  rating: number
  went_well: Generated<string>
  change: Generated<string>
  at: Generated<Date>
  recorded_by: Generated<string>
}
export interface EventSignupTable {
  st_section: number | null
  event_id: number
  member_id: number
  answer: 'yes' | 'no' | 'maybe'
  st_status: number | null
  at: Generated<Date>
  guests: Generated<number>
  recorded_by: Generated<string>
  source: Generated<'tracker' | 'scoutstracker'>
}
export interface EventShiftTable {
  id: Generated<number>
  event_id: number
  title: string
  /** Both empty for a slot with no time (something to bring, a job). */
  starts_at: Date | null
  ends_at: Date | null
  wanted: Generated<number>
  audience: Generated<'anyone' | 'youth' | 'adults'>
  /** For the youth of one of the event's sections only; null for all of them. */
  section_id: Generated<number | null>
}
/** The badge work a type of event usually covers, a section. */
export interface EventKindDefaultTable {
  section_id: number
  kind: string
  requirement_ids: Generated<string[]>
}
/** What an event costs a section that pays differently from the one running it. */
export interface EventSectionCostTable {
  event_id: number
  section_id: number
  youth_cents: Generated<number>
  leader_cents: Generated<number>
}
export interface EventShiftSignupTable {
  shift_id: number
  member_id: number
  note: Generated<string>
  created_at: Generated<Date>
  offered: Generated<boolean>
  assigned: Generated<boolean>
  told: Generated<boolean>
}
export interface EventAttendanceTable {
  st_section: number | null
  event_id: number
  member_id: number
  source: Generated<'tracker' | 'scoutstracker'>
  arrived_at: ColumnType<Date | null, Date | null | undefined, Date | null>
  left_at: ColumnType<Date | null, Date | null | undefined, Date | null>
}
export interface EventCostOverrideTable {
  st_section: number | null
  event_id: number
  member_id: number
  cents: number
  source: Generated<'tracker' | 'scoutstracker'>
}
export interface PaymentTable {
  id: Generated<number>
  member_id: number
  event_id: number | null
  cents: number
  method: 'etransfer' | 'cash' | 'cheque' | 'card' | 'credit' | 'other'
  deposit: Generated<boolean>
  on_day: string
  notes: Generated<string>
  recorded_by: Generated<string>
  recorded_by_person: number | null
  st_transaction_id: string | null
  source: Generated<'tracker' | 'scoutstracker'>
  fundraiser_id: Generated<number | null>
  created_at: ColumnType<Date, never, never>
}
export interface FundraiserTable { id: Generated<number>; section_id: number; name: string; on_day: string; total_cents: number; recorded_by: Generated<string>; recorded_by_person: number | null; created_at: Generated<Date> }
export interface RecordTable { id: Generated<number>; section_id: number; kind: 'agenda' | 'minutes' | 'financial' | 'planning' | 'resource' | 'other'; title: string; on_day: string; file_id: number; file_name: string; audience: Generated<'leaders' | 'committee'>; added_by: Generated<string>; created_at: Generated<Date> }
export interface EquipmentTable { id: Generated<number>; section_id: number; name: string; quantity: Generated<number>; condition: Generated<'good' | 'fair' | 'repair' | 'retired'>; location: Generated<string>; notes: Generated<string>; in_seacan: Generated<boolean>; updated_by: Generated<string>; updated_at: Generated<Date> }
export interface EquipmentLoanTable { id: Generated<number>; equipment_id: number; section_id: number; quantity: number; purpose: Generated<string>; due_on: string | null; taken_by: Generated<string>; taken_at: Generated<Date>; returned_at: Date | null; returned_by: Generated<string>; return_note: Generated<string> }
/** What a form said when it was submitted (activity_form.snapshot). */
export interface FormSnapshot {
  event: { title: string; startsAt: string; endsAt: string | null; allDay: boolean; location: string }
  heading: { council: string; area: string; group: string; section: string }
  attendees: { memberId: number; name: string; kind: string }[]
}
export interface TroopSettingTable {
  key: string
  value: Generated<string>
}
export interface TroopPictureTable {
  key: string
  image: Buffer
  image_type: string
  updated_at: Generated<Date>
}
export interface ActivityFormTable {
  id: Generated<number>
  event_id: number
  status: Generated<'draft' | 'submitted' | 'approved' | 'returned'>
  checklist: Generated<string[]>
  not_applicable: Generated<string[]>
  risk: 'low' | 'medium' | 'high' | null
  program: Generated<string>
  transportation: Generated<string>
  leader_in_charge: number | null
  needs_consent: Generated<boolean>
  submitted_at: Date | null
  submitted_by: Generated<string>
  submitted_by_person: number | null
  decided_at: Date | null
  decided_by: Generated<string>
  decided_by_person: number | null
  decision_note: Generated<string>
  st_form_id: string | null
  source: Generated<'tracker' | 'scoutstracker'>
  updated_at: Generated<Date>
  emergency_contact: Generated<string>
  international: Generated<boolean>
  trip_summary: Generated<string>
  tour_permit: Generated<boolean>
  two_scouter: Generated<boolean>
  snapshot: ColumnType<FormSnapshot | null, string | null, string | null>
}
export interface ConsentFormTable {
  event_id: number
  member_id: number
  agreed: Generated<string[]>
  details: Buffer
  signer_name: string
  signer_email: Generated<string>
  signed_by_person: number | null
  signed_at: Generated<Date>
  source: Generated<'tracker' | 'scoutstracker'>
}
export interface ContactPreferenceTable {
  email: string
  sms: Generated<'none' | 'urgent' | 'all'>
  reminders: Generated<'on' | 'email' | 'off'>
  digest: Generated<boolean>
  quiet: Generated<boolean>
  phone: Buffer | null
  consent_at: Date | null
  updated_at: Generated<Date>
}
export interface MessageTable {
  id: Generated<number>
  subject: string
  body: string
  sms_text: Generated<string>
  urgent: Generated<boolean>
  audience: string
  audience_label: string
  sent_by: number | null
  sent_by_name: Generated<string>
  invite_event_id: Generated<number | null>
  created_at: Generated<Date>
}
export interface MessageDeliveryTable {
  id: Generated<number>
  message_id: number
  channel: 'email' | 'sms'
  email: string
  about: string
  status: 'held' | 'test' | 'queued' | 'sent' | 'failed' | 'bounced'
  detail: Generated<string>
  at: Generated<Date>
}
export interface WireTable {
  id: Generated<number>
  direction: 'out' | 'in'
  channel: 'email' | 'sms'
  email: string
  about: Generated<string>
  subject: Generated<string>
  body: string
  message_id: number | null
  thread_id: number | null
  reply_to: number | null
  attachment_name: Generated<string>
  attachment: Generated<string>
  status: Generated<'test' | 'queued' | 'sent' | 'failed' | 'held'>
  provider_id: Generated<string>
  error: Generated<string>
  attempts: Generated<number>
  not_before: Generated<Date | null>
  digest: Generated<boolean>
  at: Generated<Date>
}
export interface SmsAskTable {
  id: Generated<number>
  email: string
  /** Null while a question to an adult about themself waits: see self. */
  member_id: number | null
  self: Generated<boolean>
  event_id: number
  message_id: number | null
  state: Generated<'waiting' | 'asked' | 'answered' | 'dropped'>
  answer: 'yes' | 'no' | 'maybe' | null
  created_at: Generated<Date>
  asked_at: Date | null
  answered_at: Date | null
}
export interface IncidentTable {
  id: Generated<number>
  happened_on: string
  event_id: number | null
  kind: Generated<'injury' | 'illness' | 'near_miss' | 'behaviour' | 'property' | 'other'>
  title: string
  what: string
  action: Generated<string>
  reported_by: string
  reported_by_person: number | null
  created_at: Generated<Date>
  reviewed_at: Date | null
  reviewed_by: Generated<string>
  review_note: Generated<string>
}
export type Audience = 'off' | 'pilot' | 'everyone'
export interface SendingPlanTable {
  only_row: Generated<boolean>
  provider: Generated<'' | 'amazon' | 'twilio'>
  email_audience: Generated<Audience>
  sms_audience: Generated<Audience>
  email_pilot: Generated<string[]>
  sms_pilot: Buffer | null
  updated_at: Generated<Date>
  updated_by: Generated<string>
}
export interface SendingSettingTable {
  provider: 'twilio' | 'sendgrid' | 'amazon'
  details: Generated<Record<string, string>>
  secret: Buffer | null
  enabled: Generated<boolean>
  updated_at: Generated<Date>
  updated_by: Generated<string>
}
export interface ThreadTable {
  id: Generated<number>
  subject: string
  started_by: number | null
  started_by_name: string
  started_by_email: string
  member_id: number | null
  status: Generated<'waiting' | 'answered' | 'closed'>
  created_at: Generated<Date>
  updated_at: Generated<Date>
}
export interface ThreadMessageTable {
  id: Generated<number>
  thread_id: number
  from_team: boolean
  person_id: number | null
  author: string
  body: string
  at: Generated<Date>
}
export interface CampBlockTable {
  id: Generated<number>
  event_id: number
  day: number
  starts: string
  ends: Generated<string>
  kind: Generated<'activity' | 'meal' | 'other'>
  title: string
  notes: Generated<string>
  lead: Generated<string>
  menu: Generated<string>
  shopping: Generated<string>
  area: Generated<string>
  requirement_ids: Generated<string[]>
  status: Generated<'agreed' | 'suggested'>
  replaces: number | null
  by_person: number | null
  by_name: Generated<string>
  created_at: Generated<Date>
}
export interface CampPlanTable {
  event_id: number
  roster: ColumnType<{ duty: string; who: string[] }[], string | undefined, string>
  gear_personal: ColumnType<string[], string | undefined, string>
  gear_troop: ColumnType<{ item: string; who: string; packed: boolean }[], string | undefined, string>
  tents: ColumnType<{ name: string; who: string[] }[], string | undefined, string>
  rides: ColumnType<{ driver: string; seats: number; who: string[]; note: string }[], string | undefined, string>
  updated_at: Generated<Date>
}
export interface EventProposalTable {
  section_id: Generated<number>
  id: Generated<number>
  by_person: number | null
  by_name: Generated<string>
  title: string
  kind: Generated<string>
  starts_at: Date
  ends_at: Date | null
  location: Generated<string>
  why: Generated<string>
  cost_youth_cents: Generated<number>
  bring: Generated<string>
  leads: Generated<string>
  timetable: ColumnType<{ day: number; starts: string; title: string }[], string | undefined, string>
  areas: Generated<string[]>
  requirement_ids: Generated<string[]>
  status: Generated<'waiting' | 'returned' | 'approved' | 'declined'>
  note: Generated<string>
  decided_by: Generated<string>
  decided_at: Date | null
  event_id: number | null
  created_at: Generated<Date>
  updated_at: Generated<Date>
}
export interface PersonAliasTable {
  email: string
  person_id: number
  created_at: Generated<Date>
}
export interface EventStAliasTable { st_id: string; event_id: number }
export interface Database {
  fundraiser: FundraiserTable
  record: RecordTable
  equipment: EquipmentTable
  equipment_loan: EquipmentLoanTable
  payment_account: { section_id: number; square_on: Generated<boolean>; square_env: Generated<'production' | 'sandbox'>; square_token: Buffer | null; square_location: Generated<string>; etransfer_email: Generated<string>; etransfer_note: Generated<string>; fee_bp: Generated<number>; fee_fixed_cents: Generated<number>; updated_by: Generated<string>; updated_at: Generated<Date> }
  payment_link: { id: Generated<number>; section_id: number; member_id: number; cents: number; charge_cents: number; gone: Generated<boolean>; square_link_id: string; square_order_id: string; url: string; status: Generated<'open' | 'paid' | 'cancelled'>; payment_id: number | null; fee_cents: Generated<number>; created_by: Generated<string>; created_at: Generated<Date>; checked_at: Date | null }
  etransfer_notice: { id: Generated<number>; section_id: number; member_id: number; cents: number; said_by: Generated<string>; said_at: Generated<Date>; status: Generated<'waiting' | 'received' | 'not_received'>; payment_id: number | null; settled_by: Generated<string>; settled_at: Date | null }
  try_step: { person_id: number; step: string; note: Generated<string>; done_at: Generated<Date> }
  event_st_alias: EventStAliasTable
  section: SectionTable
  member_section: MemberSectionTable
  person_alias: PersonAliasTable
  event_proposal: EventProposalTable
  camp_block: CampBlockTable
  camp_plan: CampPlanTable
  thread: ThreadTable
  sms_ask: SmsAskTable
  incident: IncidentTable
  thread_message: ThreadMessageTable
  troop_setting: TroopSettingTable
  troop_picture: TroopPictureTable
  contact_preference: ContactPreferenceTable
  message: MessageTable
  message_delivery: MessageDeliveryTable
  wire: WireTable
  sending_setting: SendingSettingTable
  sending_plan: SendingPlanTable
  consent_form: ConsentFormTable
  activity_form: ActivityFormTable
  event_cost_override: EventCostOverrideTable
  event_section_cost: EventSectionCostTable
  event_kind_default: EventKindDefaultTable
  payment: PaymentTable
  event: EventTable
  event_signup: EventSignupTable
  event_shift: EventShiftTable
  event_shift_signup: EventShiftSignupTable
  event_attendance: EventAttendanceTable
  requirement_mark: RequirementMarkTable
  badge_award: BadgeAwardTable
  badge_stock: BadgeStockTable
  member_note: MemberNoteTable
  member_list: MemberListTable
  member_list_member: MemberListMemberTable
  message_template: MessageTemplateTable
  qualification: QualificationTable
  member_qualification: MemberQualificationTable
  myscouts_decision: MyScoutsDecisionTable
  file: FileTable
  event_file: EventFileTable
  tally_entry: TallyEntryTable
  event_review: EventReviewTable
  badge: BadgeTable
  requirement: RequirementTable
  patrol: PatrolTable
  member: MemberTable
  waitlist: WaitlistTable
  myscouts_login: MyScoutsLoginTable
  service_pin: ServicePinTable
  ledger_entry: LedgerEntryTable
  badge_hidden: BadgeHiddenTable
  budget_line: BudgetLineTable
  task: TaskTable
  campfire: CampfireTable
  activity_idea: ActivityIdeaTable
  push_key: PushKeyTable
  push_subscription: PushSubscriptionTable
  push_queue: PushQueueTable
  member_email: MemberEmailTable
  member_viewer: MemberViewerTable
  person: PersonTable
  permission: PermissionTable
  audit: AuditTable
}

export function connect(url: string): Kysely<Database> {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: url, max: 10 }) }) })
}

export async function reachable(db: Kysely<Database>): Promise<boolean> {
  return sql`select 1`.execute(db).then(() => true, () => false)
}
