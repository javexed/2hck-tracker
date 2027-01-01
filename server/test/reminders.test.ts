// Reminders the tracker sends by itself: asked again a few days before, reminded the day before, once each.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { messenger } from '../src/routes/messages.js'
import { remindDue, windowFor } from '../src/reminders.js'
import { hourOn } from '../src/wallclock.js'

let t: Awaited<ReturnType<typeof setup>>
let post: ReturnType<typeof messenger>
let hike: number
// Ten days from now, 7 in the evening in Toronto.
const starts = hourOn(new Date(), 10, 19)
const hour = 3600000
const mail = () => t.db.selectFrom('wire').select(['email', 'subject', 'body']).where('channel', '=', 'email').orderBy('id').execute()
const run = (now: Date) => remindDue(t.db, post, 'https://tracker.example.com', now)

beforeAll(async () => {
  t = await setup('reminders', { messaging: 'test' })
  post = messenger(t.db, t.seal, 'test', 'https://tracker.example.com')
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'messages', 'schedule'])
  await t.person('mum@example.com', 'parent')
  const youth = async (first: string, parent: string, section = 3) => {
    const id = (await t.db.insertInto('member').values({ first_name: first, last_name: 'T', kind: 'youth', role: 'scout', section_id: section }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.insertInto('member_viewer').values({ member_id: id, email: parent }).execute()
    return id
  }
  await youth('Kim', 'mum@example.com')
  const lee = await youth('Lee', 'dad@example.com')
  await youth('Cubby', 'cubs@example.com', 2)
  hike = (await t.db.insertInto('event').values({ title: 'Night Hike', location: 'The hall', starts_at: starts, signups_open: true, ask_again_days: 3, remind_going: true }).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('event_signup').values({ event_id: hike, member_id: lee, answer: 'yes' }).execute()
})
afterAll(async () => t?.close())

describe('asking again', () => {
  it('waits for 9 in the morning on its day', async () => {
    expect(await run(new Date(windowFor(starts, 3).from.getTime() - hour))).toBe(0)
    expect(await run(new Date(windowFor(starts, 4).from.getTime() + hour))).toBe(0)
  })
  it('asks only those of the section who have not answered, with the answer links, once', async () => {
    const now = new Date(windowFor(starts, 3).from.getTime() + hour)
    expect(await run(now)).toBe(1)
    const got = await mail()
    expect(got.map((m) => m.email)).toEqual(['mum@example.com'])
    expect(got[0]!.subject).toBe('Are you coming? Night Hike')
    expect(got[0]!.body).toContain(`Yes: https://tracker.example.com/events/${hike}?answer=yes`)
    expect(got[0]!.body).toContain('Automatic reminder, for the Scouter team')
    expect(await run(now)).toBe(0)
    expect((await mail()).length).toBe(1)
  })
})
describe('the reminder to those going', () => {
  it('goes the day before, to those who said yes, once', async () => {
    const now = new Date(windowFor(starts, 1).from.getTime() + 2 * hour)
    expect(await run(now)).toBe(1)
    const got = (await mail()).filter((m) => m.subject.startsWith('Tomorrow'))
    expect(got.map((m) => m.email)).toEqual(['dad@example.com'])
    expect(got[0]!.body).toContain('Night Hike is tomorrow')
    expect(await run(now)).toBe(0)
  })
  it('is not made up after its day has gone, and never goes for a cancelled event', async () => {
    const late = (await t.db.insertInto('event').values({ title: 'Late', starts_at: starts, remind_going: true }).returning('id').executeTakeFirstOrThrow()).id
    expect(await run(new Date(windowFor(starts, 1).to.getTime() + hour))).toBe(0)
    await t.db.updateTable('event').set({ status: 'cancelled' }).where('id', '=', late).execute()
    expect(await run(new Date(windowFor(starts, 1).from.getTime() + hour))).toBe(0)
  })
})
describe('how to reach me', () => {
  it('lets a parent turn the reminders off, and keeps the choice when only texts are changed', async () => {
    expect((await t.as('mum@example.com', 'GET', '/api/contact')).json().reminders).toBe('on')
    expect((await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'none', phone: '', reminders: 'off' })).json().reminders).toBe('off')
    expect((await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'none', phone: '' })).json().reminders).toBe('off')
    const other = (await t.db.insertInto('event').values({ title: 'Quiet', starts_at: starts, signups_open: true, ask_again_days: 3 }).returning('id').executeTakeFirstOrThrow()).id
    await run(new Date(windowFor(starts, 3).from.getTime() + hour))
    // Kim's mum has said no reminders; Lee's dad has not answered this one and is asked.
    expect((await mail()).filter((m) => m.subject === 'Are you coming? Quiet').map((m) => m.email)).toEqual(['dad@example.com'])
    // A message a Scouter sends still reaches her.
    await t.as('admin@example.com', 'POST', '/api/messages', { audience: { kind: 'event_unanswered', eventId: other }, subject: 'From a Scouter', body: 'Hello', smsText: '', urgent: false })
    expect((await mail()).filter((m) => m.subject === 'From a Scouter').map((m) => m.email).sort()).toEqual(['dad@example.com', 'mum@example.com'])
  })
})
describe('the event form', () => {
  it('keeps the reminders, shows when they went, and sends them again when the event is moved', async () => {
    const e = (await t.as('admin@example.com', 'GET', `/api/events/${hike}`)).json()
    expect(e.reminders).toMatchObject({ askAgainDays: 3, remindGoing: true })
    expect(e.reminders.askedAgainAt).toBeTruthy()
    const input = { title: e.title, kind: 'Hike', startsAt: new Date(starts.getTime() + 7 * 86400000).toISOString(), endsAt: null, allDay: false, location: e.location, status: 'scheduled', description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, signupsOpen: true, requirementIds: [], askAgainDays: 5, remindGoing: false }
    expect((await t.as('admin@example.com', 'PUT', `/api/events/${hike}`, input)).statusCode).toBe(200)
    expect((await t.as('admin@example.com', 'GET', `/api/events/${hike}`)).json().reminders).toEqual({ askAgainDays: 5, remindGoing: false, askedAgainAt: null, remindedAt: null })
  })
  it('does not show the reminders to a family', async () => {
    expect((await t.as('mum@example.com', 'GET', `/api/events/${hike}`)).json().reminders).toBeNull()
  })
})
describe('a reminder that could not be handed over', () => {
  it('is tried again at the next look, goes once when two look together, and does not hold up another event', async () => {
    const when = hourOn(new Date(), 12, 10)
    const lee = (await t.db.selectFrom('member').select('id').where('first_name', '=', 'Lee').executeTakeFirstOrThrow()).id
    const make = async (title: string) => {
      const id = (await t.db.insertInto('event').values({ title, location: 'The lake', starts_at: when, signups_open: true, remind_going: true }).returning('id').executeTakeFirstOrThrow()).id
      await t.db.insertInto('event_signup').values({ event_id: id, member_id: lee, answer: 'yes' }).execute()
      return id
    }
    const canoe = await make('Canoe Day'), swim = await make('Swim Day')
    const now = new Date(windowFor(when, 1).from.getTime() + hour)
    const tomorrow = async (title: string) => (await mail()).filter((m) => m.subject === `Tomorrow: ${title}`).length
    const stamped = async (id: number) => (await t.db.selectFrom('event').select('reminded_at').where('id', '=', id).executeTakeFirstOrThrow()).reminded_at
    // The canoe day's cannot be handed over; the swim day's still goes.
    const broken = { send: ((by, b, section) => (b.subject.includes('Canoe') ? Promise.reject(new Error('the database went away')) : post.send(by, b, section))) as typeof post.send }
    await expect(remindDue(t.db, broken, '', now)).rejects.toThrow('the database went away')
    expect(await stamped(canoe)).toBeNull()
    expect(await stamped(swim)).not.toBeNull()
    expect([await tomorrow('Canoe Day'), await tomorrow('Swim Day')]).toEqual([0, 1])
    // Next look, and two of them at once.
    const both = await Promise.all([run(new Date(now.getTime() + 5 * 60000)), run(new Date(now.getTime() + 5 * 60000))])
    expect(both[0]! + both[1]!).toBe(1)
    expect(await stamped(canoe)).not.toBeNull()
    expect([await tomorrow('Canoe Day'), await tomorrow('Swim Day')]).toEqual([1, 1])
    expect(await run(new Date(now.getTime() + 10 * 60000))).toBe(0)
  })
})
describe('a day in Toronto', () => {
  it('starts at midnight there, winter and summer', async () => {
    const { dayAt, endOfDay } = await import('../src/wallclock.js')
    expect(dayAt('2027-01-15').toISOString()).toBe('2027-01-15T05:00:00.000Z')
    expect(dayAt('2027-07-15').toISOString()).toBe('2027-07-15T04:00:00.000Z')
    expect(dayAt('2027-07-15', 12).toISOString()).toBe('2027-07-15T16:00:00.000Z')
    expect(endOfDay('2027-07-15').toISOString()).toBe('2027-07-16T03:59:59.000Z')
    // The days the clocks change.
    expect(dayAt('2027-03-14').toISOString()).toBe('2027-03-14T05:00:00.000Z')
    expect(endOfDay('2027-03-14').toISOString()).toBe('2027-03-15T03:59:59.000Z')
    expect(dayAt('2027-11-07').toISOString()).toBe('2027-11-07T04:00:00.000Z')
    expect(endOfDay('2027-11-07').toISOString()).toBe('2027-11-08T04:59:59.000Z')
  })
})
