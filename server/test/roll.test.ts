// The roll on a Scouter's home page while an event is on: when it shows, who is listed and in what
// order, one tap marking one person, any leader allowed, and "finished" taking it away.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const ids: Record<string, number> = {}
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000)
const event = async (title: string, starts: number, ends: number | null, more: Record<string, unknown> = {}) =>
  (await t.db.insertInto('event').values({ title, starts_at: at(starts), ends_at: ends === null ? null : at(ends), ...more }).returning('id').executeTakeFirstOrThrow()).id
const now = async (who = 'door@example.com') => (await t.as(who, 'GET', '/api/roll/now')).json() as { events: { eventId: number; title: string; groups: { title: string; people: { memberId: number; name: string; here: boolean }[] }[] }[] }

beforeAll(async () => {
  t = await setup('roll')
  await t.person('door@example.com', 'leader', []) // a leader with no extra permissions
  await t.person('mum@example.com', 'parent')
  const patrol = (await t.db.insertInto('patrol').values({ name: 'Otters' }).returning('id').executeTakeFirstOrThrow()).id
  const member = async (first_name: string, kind: 'youth' | 'leader', patrol_id: number | null = null, status: 'active' | 'withdrawn' = 'active') => {
    ids[first_name] = (await t.db.insertInto('member').values({ first_name, last_name: 'T', kind, role: kind === 'youth' ? 'scout' : 'scouter', patrol_id, status }).returning('id').executeTakeFirstOrThrow()).id
  }
  await member('Ava', 'youth', patrol); await member('Bo', 'youth', patrol); await member('Cy', 'youth'); await member('Gone', 'youth', null, 'withdrawn'); await member('Lee', 'leader')
  ids.meeting = await event('Troop meeting', -20, 70)
  await t.db.insertInto('event_signup').values({ event_id: ids.meeting!, member_id: ids.Bo!, answer: 'yes' }).execute()
  await event('Next week', 7 * 24 * 60, 7 * 24 * 60 + 90)
  await event('Ended this morning', -600, -400)
  await event('A date to remember', -10, 60, { no_attendance: true })
  await event('Cancelled', -10, 60, { status: 'cancelled' })
  ids.early = await event('Starting in 20 minutes', 20, null)
})
afterAll(async () => t?.close())

describe('the roll while an event is on', () => {
  it('shows only what is on now: from half an hour before until two hours after', async () => {
    expect((await now()).events.map((e) => e.title)).toEqual(['Troop meeting', 'Starting in 20 minutes'])
    expect((await now('mum@example.com')).events).toEqual([])
  })
  it('lists those who said yes first, then the rest by small group, then Scouters', async () => {
    const [meeting] = (await now()).events
    expect(meeting!.groups.map((g) => [g.title, g.people.map((p) => p.name)])).toEqual([
      ['Said they are coming', ['Bo T']], ['Otters', ['Ava T']], ['Others', ['Cy T']], ['Scouters', ['Lee T']],
    ])
  })
  it('marks one person at a tap, for any leader, and undoes it', async () => {
    const url = (who: string) => `/api/events/${ids.meeting}/attendance/${ids[who]}`
    expect((await t.as('mum@example.com', 'PUT', url('Ava'), { here: true })).statusCode).toBe(403)
    expect((await t.as('door@example.com', 'PUT', url('Ava'), { here: true })).statusCode).toBe(204)
    expect((await t.as('door@example.com', 'PUT', url('Ava'), { here: true })).statusCode).toBe(204) // twice is once
    expect((await t.as('door@example.com', 'PUT', url('Lee'), { here: true })).statusCode).toBe(204)
    expect((await t.as('door@example.com', 'PUT', `/api/events/${ids.meeting}/attendance/999999`, { here: true })).statusCode).toBe(404)
    const here = async () => (await now()).events[0]!.groups.flatMap((g) => g.people).filter((p) => p.here).map((p) => p.name)
    expect(await here()).toEqual(['Ava T', 'Lee T'])
    expect((await t.as('door@example.com', 'PUT', url('Lee'), { here: false })).statusCode).toBe(204)
    expect(await here()).toEqual(['Ava T'])
    expect(await t.db.selectFrom('event_attendance').select('member_id').where('event_id', '=', ids.meeting!).execute()).toEqual([{ member_id: ids.Ava }])
  })
  it('keeps the time of signing in, signs out and back in, and keeps both when attendance is saved as a whole', async () => {
    const url = (who: string) => `/api/events/${ids.meeting}/attendance/${ids[who]}`
    const row = async (who: string) => t.db.selectFrom('event_attendance').select(['arrived_at', 'left_at']).where('event_id', '=', ids.meeting!).where('member_id', '=', ids[who]!).executeTakeFirst()
    const ava = await row('Ava')
    expect(ava!.arrived_at).toBeInstanceOf(Date)
    expect(ava!.left_at).toBeNull()
    // A second "here" does not move the time they arrived.
    await t.as('door@example.com', 'PUT', url('Ava'), { here: true })
    expect((await row('Ava'))!.arrived_at).toEqual(ava!.arrived_at)
    expect((await t.as('door@example.com', 'PUT', url('Ava'), { here: true, left: true })).statusCode).toBe(204)
    expect((await row('Ava'))!.left_at).toBeInstanceOf(Date)
    const person = (await now()).events[0]!.groups.flatMap((g) => g.people).find((p) => p.name === 'Ava T') as unknown as { here: boolean; arrivedAt: string | null; leftAt: string | null }
    expect(person).toMatchObject({ here: true, arrivedAt: ava!.arrived_at!.toISOString() })
    expect(person.leftAt).toBeTruthy()
    await t.as('door@example.com', 'PUT', url('Ava'), { here: true, left: false })
    expect((await row('Ava'))!.left_at).toBeNull()
    // Signed out without ever being signed in: they were there, with no arrival time.
    await t.as('door@example.com', 'PUT', url('Cy'), { here: true, left: true })
    expect(await row('Cy')).toMatchObject({ arrived_at: null })
    expect((await row('Cy'))!.left_at).toBeInstanceOf(Date)
    await t.as('door@example.com', 'PUT', url('Cy'), { here: false })
    // Saving the whole list from the event's page keeps Ava's time and adds Bo without one.
    await t.person('plan@example.com', 'leader', ['schedule', 'basic'])
    const other = (await t.db.insertInto('event').values({ title: 'Whole list', starts_at: at(-3000), ends_at: at(-2900) }).returning('id').executeTakeFirstOrThrow()).id
    await t.as('door@example.com', 'PUT', `/api/events/${other}/attendance/${ids.Ava}`, { here: true })
    await t.as('door@example.com', 'PUT', `/api/events/${other}/attendance/${ids.Cy}`, { here: true })
    expect((await t.as('plan@example.com', 'PUT', `/api/events/${other}/attendance`, { memberIds: [ids.Ava, ids.Bo] })).statusCode).toBe(204)
    const kept = await t.db.selectFrom('event_attendance').select(['member_id', 'arrived_at']).where('event_id', '=', other).orderBy('member_id').execute()
    expect(kept.map((k) => [k.member_id, k.arrived_at !== null])).toEqual([[ids.Ava, true], [ids.Bo, false]])
    const people = (await t.as('plan@example.com', 'GET', `/api/events/${other}`)).json().people as { memberId: number; arrivedAt: string | null }[]
    expect(people.find((x) => x.memberId === ids.Ava)!.arrivedAt).toBeTruthy()
  })
  it('has the same roll on a page of its own at any time, and takes a tap kept on the phone with its own time', async () => {
    const past = (await t.db.insertInto('event').values({ title: 'Last week', starts_at: at(-7 * 24 * 60), ends_at: at(-7 * 24 * 60 + 90) }).returning('id').executeTakeFirstOrThrow()).id
    expect((await t.as('mum@example.com', 'GET', `/api/events/${past}/door`)).statusCode).toBe(403)
    const door = (await t.as('door@example.com', 'GET', `/api/events/${past}/door`)).json()
    expect(door.groups.map((g: { title: string }) => g.title)).toEqual(['Otters', 'Others', 'Scouters'])
    const earlier = at(-25).toISOString()
    await t.as('door@example.com', 'PUT', `/api/events/${past}/attendance/${ids.Bo}`, { here: true, at: earlier })
    // A time from long ago, or from the future, is not believed.
    await t.as('door@example.com', 'PUT', `/api/events/${past}/attendance/${ids.Cy}`, { here: true, at: at(-9 * 24 * 60).toISOString() })
    const rows = await t.db.selectFrom('event_attendance').select(['member_id', 'arrived_at']).where('event_id', '=', past).execute()
    expect(rows.find((r) => r.member_id === ids.Bo)!.arrived_at!.toISOString()).toBe(earlier)
    expect(Date.now() - rows.find((r) => r.member_id === ids.Cy)!.arrived_at!.getTime()).toBeLessThan(60_000)
    expect((await t.as('door@example.com', 'GET', `/api/events/${past}`)).json().may.door).toBe(true)
  })
  it('leaves the home page when a leader says it is finished, keeping who came', async () => {
    expect((await t.as('mum@example.com', 'POST', `/api/events/${ids.meeting}/roll/done`)).statusCode).toBe(403)
    expect((await t.as('door@example.com', 'POST', `/api/events/${ids.meeting}/roll/done`)).statusCode).toBe(204)
    expect((await now()).events.map((e) => e.title)).toEqual(['Starting in 20 minutes'])
    expect(await t.db.selectFrom('event_attendance').select('member_id').where('event_id', '=', ids.meeting!).execute()).toHaveLength(1)
  })
})
