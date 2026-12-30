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
export async function syncEventCounts(db: Kysely<Database> | Transaction<Database>, eventId: number) {
  await db.deleteFrom('tally_entry').where('event_id', '=', eventId).where('auto', '=', true).execute()
  const e = await db.selectFrom('event').select(['title', 'starts_at', 'status', 'nights', 'hikes', 'service_hours']).where('id', '=', eventId).executeTakeFirst()
  if (!e || e.status === 'cancelled') return
  const amounts: [Counter, number][] = [['nights', e.nights], ['hikes', e.hikes], ['serviceHours', Number(e.service_hours)]]
  const wanted = amounts.filter(([, n]) => n > 0)
  if (!wanted.length) return
  const youth = await db.selectFrom('event_attendance').innerJoin('member', 'member.id', 'event_attendance.member_id').select('member.id')
    .where('event_attendance.event_id', '=', eventId).where('member.kind', '=', 'youth').execute()
  if (!youth.length) return
  const known = new Set((await db.selectFrom('requirement').select('id').where('id', 'in', wanted.flatMap(([c]) => [...COUNTERS[c]])).execute()).map((r) => r.id))
  const at = noonOn(e.starts_at.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }))
  const values = youth.flatMap((y) => wanted.flatMap(([c, amount]) => COUNTERS[c].filter((r) => known.has(r)).map((requirement_id) => ({
    member_id: y.id, requirement_id, kind: 'add' as const, amount, at, recorded_by: 'Attendance', recorded_by_person: null, notes: e.title, st_outing_id: null, event_id: eventId, auto: true, source: 'tracker' as const,
  }))))
  if (values.length) await db.insertInto('tally_entry').values(values).execute()
}
