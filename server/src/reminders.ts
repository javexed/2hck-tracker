// Reminders the tracker sends by itself. An event can ask again those who have not answered, a number
// of days before it, and remind those going, the day before. Each goes out once, on its day, between
// 9 in the morning and 8 at night in Toronto: a day that was missed is not made up at some other hour.
import type { Kysely, Selectable } from 'kysely'
import type { Database, EventTable } from './db.js'
import { takesAnswers } from './incoming.js'
import type { Messenger } from './routes/messages.js'
import { hourOn } from './wallclock.js'

const FROM = 'Automatic reminder'
const TZ = 'America/Toronto'
type Event = Selectable<EventTable>

const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric' })
const timeOf = (d: Date) => d.toLocaleTimeString('en-CA', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).replace(':00', '')
/** "Saturday, January 9 at 7 p.m., at the hall" */
export const whenWhere = (e: Pick<Event, 'starts_at' | 'all_day' | 'location'>) => `${dayOf(e.starts_at)}${e.all_day ? '' : ` at ${timeOf(e.starts_at)}`}${e.location ? `, ${e.location}` : ''}`

/** The window a reminder goes out in: from 9 to 8 on the day that many days before the event's. */
export const windowFor = (startsAt: Date, daysBefore: number) => ({ from: hourOn(startsAt, -daysBefore, 9), to: hourOn(startsAt, -daysBefore, 20) })
const due = (startsAt: Date, daysBefore: number, now: Date) => { const w = windowFor(startsAt, daysBefore); return now >= w.from && now < w.to }

/** Sends whatever is due now. Returns how many reminders went out. */
export async function remindDue(db: Kysely<Database>, m: Pick<Messenger, 'send'>, publicUrl = '', now = new Date()): Promise<number> {
  const soon = new Date(now.getTime() + 16 * 86400000)
  const events = await db.selectFrom('event').selectAll().where('status', '!=', 'cancelled').where('no_attendance', '=', false).where('starts_at', '>', now).where('starts_at', '<', soon)
    .where((eb) => eb.or([eb.and([eb('ask_again_days', 'is not', null), eb('asked_again_at', 'is', null)]), eb.and([eb('remind_going', '=', true), eb('reminded_at', 'is', null)])])).execute()
  let sent = 0
  for (const e of events) {
    const section = e.section_id ?? e.sections[0]
    if (section === undefined || section === null) continue
    const page = publicUrl ? `${publicUrl}/events/${e.id}` : ''
    // Marked first, so two timers at once cannot both send it.
    const claim = (column: 'asked_again_at' | 'reminded_at') => db.updateTable('event').set({ [column]: now }).where('id', '=', e.id).where(column, 'is', null).returning('id').executeTakeFirst()
    if (e.ask_again_days !== null && !e.asked_again_at && takesAnswers(e) && due(e.starts_at, e.ask_again_days, now) && (await claim('asked_again_at'))) {
      const r = await m.send({ me: null, name: FROM, reminder: true }, {
        audience: { kind: 'event_unanswered', eventId: e.id }, urgent: false, inviteEventId: e.id,
        subject: `Are you coming? ${e.title}`,
        body: `We have not heard yet whether you are coming to ${e.title}: ${whenWhere(e)}.\n\nPlease let us know, yes or no.`,
        smsText: `${e.title}, ${whenWhere(e)}: we have not heard from you yet.`,
      }, section)
      if ('id' in r) sent++
    }
    if (e.remind_going && !e.reminded_at && due(e.starts_at, 1, now) && (await claim('reminded_at'))) {
      const r = await m.send({ me: null, name: FROM, reminder: true }, {
        audience: { kind: 'event_going', eventId: e.id }, urgent: false,
        subject: `Tomorrow: ${e.title}`,
        body: `A reminder that ${e.title} is tomorrow: ${whenWhere(e)}.${page ? `\n\nIf plans have changed, please change your answer: ${page}` : ''}`,
        smsText: `Reminder: ${e.title} is tomorrow, ${whenWhere(e)}.`,
      }, section)
      if ('id' in r) sent++
    }
  }
  return sent
}
