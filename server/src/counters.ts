// Nights at camp, hikes and service hours: an event can carry these numbers,
// and every youth who came gets them. The catalogue counts them once per
// stage (Camping Skills 2 asks for 2 nights, stage 3 for 7, ...), so one night
// is an entry against each of those requirements.
import type { Kysely, Transaction } from 'kysely'
import type { Database } from './db.js'
import { noonOn } from './routes/signoff.js'

export const COUNTERS = {
  nights: ['campingskills2.13', 'campingskills3.15', 'campingskills4.12', 'campingskills5.17', 'campingskills6.19a', 'campingskills7.15a', 'campingskills8.8', 'campingskills9.6'],
  hikes: ['trailskills1.10', 'trailskills2.8', 'trailskills3.12a', 'trailskills4.17a', 'trailskills5.18a', 'trailskills6.19a', 'trailskills7.15', 'trailskills8.8a'],
  serviceHours: ['chiefscoutsawardcp.C3'],
} as const
export type Counter = keyof typeof COUNTERS

/** A member's total for a counter: the most any of its requirements has reached. */
export const counterTotal = (tally: (requirementId: string) => number, counter: Counter) => Math.max(0, ...COUNTERS[counter].map(tally))

/** Rewrites what this event adds: its numbers, for the youth marked as having come. */
export async function syncEventCounts(outer: Kysely<Database> | Transaction<Database>, eventId: number): Promise<void> {
  // Taking away and putting back happen as one step: on its own, each would be over before the next began.
  if (!outer.isTransaction) return outer.transaction().execute((tx) => syncEventCounts(tx, eventId))
  const db = outer
  // One at a time for an event. Two people saving the roll together would each take away the old entries and
  // each put theirs back: every youth counted twice. The second now waits here, then sees what the first left.
  await db.selectFrom('event').select('id').where('id', '=', eventId).forNoKeyUpdate().execute()
  await db.deleteFrom('tally_entry').where('event_id', '=', eventId).where('auto', '=', true).execute()
  const e = await db.selectFrom('event').select(['title', 'starts_at', 'status', 'nights', 'hikes', 'service_hours', 'shift_hours_count']).where('id', '=', eventId).executeTakeFirst()
  if (!e || e.status === 'cancelled') return
  const youth = await db.selectFrom('event_attendance').innerJoin('member', 'member.id', 'event_attendance.member_id').select('member.id')
    .where('event_attendance.event_id', '=', eventId).where('member.kind', '=', 'youth').execute()
  if (!youth.length) return
  // A youth on shifts gets the hours of their own shifts as service hours, in place of the event's one number.
  const onShift = new Map<number, number>()
  if (e.shift_hours_count)
    for (const r of await db.selectFrom('event_shift_signup').innerJoin('event_shift', 'event_shift.id', 'event_shift_signup.shift_id')
      .select(['event_shift_signup.member_id', 'event_shift.starts_at', 'event_shift.ends_at']).where('event_shift.event_id', '=', eventId).where('event_shift_signup.assigned', '=', true).execute())
      // A slot with no time (something to bring) has no hours.
      if (r.starts_at && r.ends_at) onShift.set(r.member_id, (onShift.get(r.member_id) ?? 0) + (r.ends_at.getTime() - r.starts_at.getTime()) / 3600000)
  const amountsFor = (memberId: number): [Counter, number][] =>
    [['nights', e.nights], ['hikes', e.hikes], ['serviceHours', onShift.has(memberId) ? Math.round(onShift.get(memberId)! * 4) / 4 : Number(e.service_hours)]]
  const known = new Set((await db.selectFrom('requirement').select('id').where('id', 'in', Object.values(COUNTERS).flat()).execute()).map((r) => r.id))
  const at = noonOn(e.starts_at.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }))
  const values = youth.flatMap((y) => amountsFor(y.id).filter(([, n]) => n > 0).flatMap(([c, amount]) => COUNTERS[c].filter((r) => known.has(r)).map((requirement_id) => ({
    member_id: y.id, requirement_id, kind: 'add' as const, amount, at, recorded_by: 'Attendance', recorded_by_person: null, notes: e.title, st_outing_id: null, event_id: eventId, auto: true, source: 'tracker' as const,
  }))))
  if (values.length) await db.insertInto('tally_entry').values(values).execute()
}
