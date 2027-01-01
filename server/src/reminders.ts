// Reminders the tracker sends by itself. An event can ask again those who have not answered, a number
// of days before it, and remind those going, the day before. Each goes out once, on its day, between
// 9 in the morning and 8 at night in Toronto: a day that was missed is not made up at some other hour.
// One that could not be handed over is tried again at the next look, while its day lasts.
import { sql, type Kysely, type Selectable } from 'kysely'
import type { Database, EventTable } from './db.js'
import { takesAnswers } from './incoming.js'
import type { Messenger } from './routes/messages.js'
import { hourOn } from './wallclock.js'

const FROM = 'Automatic reminder'
/** The advisory lock's first number: reminders. The second is the event. */
const LOCK = 7301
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
  const failed: unknown[] = []
  for (const e of events) {
    const section = e.section_id ?? e.sections[0]
    if (section === undefined || section === null) continue
    const page = publicUrl ? `${publicUrl}/events/${e.id}` : ''
    // Marked once it has been handed over, so a failure or a restart in between leaves it to be tried again.
    // One look at a time has the event (a lock that goes when this ends), so two timers cannot both send it.
    const once = async (column: 'asked_again_at' | 'reminded_at', send: () => ReturnType<Messenger['send']>) => {
      try {
        await db.transaction().execute(async (tx) => {
          const mine = await sql<{ ok: boolean }>`select pg_try_advisory_xact_lock(${LOCK}, ${e.id}) as ok`.execute(tx)
          if (!mine.rows[0]?.ok) return
          if (!(await tx.selectFrom('event').select('id').where('id', '=', e.id).where(column, 'is', null).executeTakeFirst())) return
          const r = await send()
          await tx.updateTable('event').set({ [column]: now }).where('id', '=', e.id).execute()
          if ('id' in r) sent++
        })
      } catch (err) { failed.push(err) }
    }
    if (e.ask_again_days !== null && !e.asked_again_at && takesAnswers(e) && due(e.starts_at, e.ask_again_days, now))
      await once('asked_again_at', () => m.send({ me: null, name: FROM, reminder: true }, {
        audience: { kind: 'event_unanswered', eventId: e.id }, urgent: false, inviteEventId: e.id,
        subject: `Are you coming? ${e.title}`,
        body: `We have not heard yet whether you are coming to ${e.title}: ${whenWhere(e)}.\n\nPlease let us know, yes or no.`,
        smsText: `${e.title}, ${whenWhere(e)}: we have not heard from you yet.`,
      }, section))
    if (e.remind_going && !e.reminded_at && due(e.starts_at, 1, now))
      await once('reminded_at', () => m.send({ me: null, name: FROM, reminder: true }, {
        audience: { kind: 'event_going', eventId: e.id }, urgent: false,
        subject: `Tomorrow: ${e.title}`,
        body: `A reminder that ${e.title} is tomorrow: ${whenWhere(e)}.${page ? `\n\nIf plans have changed, please change your answer: ${page}` : ''}`,
        smsText: `Reminder: ${e.title} is tomorrow, ${whenWhere(e)}.`,
      }, section))
  }
  // The others have gone out; what went wrong with one is for the log.
  if (failed.length) throw failed.length === 1 ? failed[0] : new AggregateError(failed, 'reminders not sent')
  return sent
}
