// Shifts: set by those who plan events, signed up for by families and Scouters, counted as service hours.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let sale: number, kim: number, lee: number, cub: number
const at = (hours: number) => new Date(Date.now() + 3 * 86400000 + hours * 3600000).toISOString()
const get = async (who: string) => (await t.as(who, 'GET', `/api/events/${sale}/shifts`)).json()
const on = (who: string, shift: number, member: number, yes = true) => t.as(who, 'PUT', `/api/events/${sale}/shifts/${shift}/members/${member}`, { on: yes })

beforeAll(async () => {
  t = await setup('shifts')
  await t.person('plan@example.com', 'leader', ['basic', 'schedule'])
  await t.person('helper@example.com', 'committee', ['basic']) // sees the roster without planning events: every leader plans them now
  await t.person('mum@example.com', 'parent')
  await t.person('dad@example.com', 'parent')
  const youth = async (first: string, parent: string, section = 3) => {
    const id = (await t.db.insertInto('member').values({ first_name: first, last_name: 'T', kind: 'youth', role: 'scout', section_id: section }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.insertInto('member_viewer').values({ member_id: id, email: parent }).execute()
    return id
  }
  kim = await youth('Kim', 'mum@example.com'); lee = await youth('Lee', 'dad@example.com'); cub = await youth('Cubby', 'dad@example.com', 2)
  await t.db.insertInto('badge').values({ id: 'chiefscoutsawardcp', name: "Chief Scout's Award", short_name: 'CSA', type: 'Award' }).execute()
  await t.db.insertInto('requirement').values({ id: 'chiefscoutsawardcp.C3', badge_id: 'chiefscoutsawardcp', code: 'C3', text: 'Service hours', position: 1 }).execute()
  sale = (await t.db.insertInto('event').values({ title: 'Apple Day', starts_at: new Date(at(0)), ends_at: new Date(at(6)), signups_open: true, service_hours: 1 }).returning('id').executeTakeFirstOrThrow()).id
})
afterAll(async () => t?.close())

describe('shifts', () => {
  let first: number, second: number
  it('are set by those who plan events', async () => {
    const body = { hoursCount: true, shifts: [{ title: 'Morning table', startsAt: at(0), endsAt: at(2.5), wanted: 1 }, { title: 'Afternoon table', startsAt: at(3), endsAt: at(6), wanted: 0 }] }
    expect((await t.as('helper@example.com', 'PUT', `/api/events/${sale}/shifts`, body)).statusCode).toBe(403)
    expect((await t.as('plan@example.com', 'PUT', `/api/events/${sale}/shifts`, { hoursCount: true, shifts: [{ title: 'Backwards', startsAt: at(2), endsAt: at(1), wanted: 0 }] })).statusCode).toBe(400)
    const made = (await t.as('plan@example.com', 'PUT', `/api/events/${sale}/shifts`, body)).json()
    expect(made.shifts.map((s: { title: string; wanted: number; taken: number }) => [s.title, s.wanted, s.taken])).toEqual([['Morning table', 1, 0], ['Afternoon table', 0, 0]])
    first = made.shifts[0].id; second = made.shifts[1].id
  })
  it('a family signs up its own, not someone else\'s, and a full shift is full', async () => {
    expect((await get('mum@example.com')).pick).toEqual([{ memberId: 0, name: 'mum', own: true, youth: false }, { memberId: kim, name: 'Kim T', own: true, youth: true }])
    expect((await on('mum@example.com', first, lee)).statusCode).toBe(403)
    expect((await on('mum@example.com', first, kim)).statusCode).toBe(200)
    expect((await on('mum@example.com', first, kim)).statusCode).toBe(200) // twice is once
    expect((await on('dad@example.com', first, lee)).statusCode).toBe(409)
    expect((await on('dad@example.com', second, lee)).statusCode).toBe(200)
    // Another family sees how many, not who.
    const seen = await get('dad@example.com')
    expect(seen.shifts.map((s: { taken: number; people: { name: string }[] }) => [s.taken, s.people.map((p) => p.name)])).toEqual([[1, []], [1, ['Lee T']]])
    expect((await get('helper@example.com')).shifts[0].people).toEqual([{ memberId: kim, name: 'Kim T', note: '' }])
  })
  it('a Scouter who sees the roster adds anyone; one who plans events may go over the number', async () => {
    expect((await on('helper@example.com', first, lee)).statusCode).toBe(409)
    expect((await on('plan@example.com', first, lee)).statusCode).toBe(200)
    expect((await on('plan@example.com', first, lee, false)).statusCode).toBe(200)
    expect((await get('helper@example.com')).pick.some((p: { memberId: number }) => p.memberId === cub)).toBe(false)
  })
  it('gives a youth who came the hours of their own shifts, and others the event\'s number', async () => {
    const sam = (await t.db.insertInto('member').values({ first_name: 'Sam', last_name: 'T', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()).id
    await t.as('plan@example.com', 'PUT', `/api/events/${sale}/attendance`, { memberIds: [kim, lee, sam] })
    const hours = async (member: number) => Number((await t.db.selectFrom('tally_entry').select('amount').where('event_id', '=', sale).where('member_id', '=', member).where('requirement_id', '=', 'chiefscoutsawardcp.C3').executeTakeFirst())?.amount ?? 0)
    expect([await hours(kim), await hours(lee), await hours(sam)]).toEqual([2.5, 3, 1])
    await on('mum@example.com', second, kim)
    expect(await hours(kim)).toBe(5.5)
    await t.as('plan@example.com', 'PUT', `/api/events/${sale}/shifts`, { hoursCount: false, shifts: (await get('plan@example.com')).shifts.map((s: { id: number; title: string; startsAt: string; endsAt: string; wanted: number }) => ({ id: s.id, title: s.title, startsAt: s.startsAt, endsAt: s.endsAt, wanted: s.wanted })) })
    expect(await hours(kim)).toBe(1)
  })
  it('keeps sign-ups when a shift is changed, drops them with a shift that is removed, and moves with the event', async () => {
    const now = (await get('plan@example.com')).shifts
    const kept = (await t.as('plan@example.com', 'PUT', `/api/events/${sale}/shifts`, { hoursCount: true, shifts: [{ id: now[1].id, title: 'Afternoon', startsAt: now[1].startsAt, endsAt: now[1].endsAt, wanted: 4 }] })).json()
    expect(kept.shifts.map((s: { title: string; taken: number }) => [s.title, s.taken])).toEqual([['Afternoon', 2]])
    const e = (await t.as('plan@example.com', 'GET', `/api/events/${sale}`)).json()
    const later = new Date(new Date(e.startsAt).getTime() + 86400000).toISOString()
    expect((await t.as('plan@example.com', 'PUT', `/api/events/${sale}`, { title: e.title, kind: 'Fundraiser', startsAt: later, endsAt: null, allDay: false, location: '', status: 'scheduled', description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, signupsOpen: true, requirementIds: [] })).statusCode).toBe(200)
    expect(new Date((await get('plan@example.com')).shifts[0].startsAt).getTime()).toBe(new Date(now[1].startsAt).getTime() + 86400000)
  })
  it('takes slots with no time (something to bring) and a note with a sign-up', async () => {
    const now = (await get('plan@example.com')).shifts
    const keep = now.map((x: { id: number; title: string; startsAt: string; endsAt: string; wanted: number }) => ({ id: x.id, title: x.title, startsAt: x.startsAt, endsAt: x.endsAt, wanted: x.wanted }))
    const put = (shifts: unknown[]) => t.as('plan@example.com', 'PUT', `/api/events/${sale}/shifts`, { hoursCount: true, shifts })
    // A start with no end is neither one thing nor the other.
    expect((await put([...keep, { title: 'Half', startsAt: at(1), endsAt: null, wanted: 0 }])).statusCode).toBe(400)
    const made = (await put([{ title: 'Bring a tarp', startsAt: null, endsAt: null, wanted: 1 }, ...keep])).json()
    // Those with a time come first, in order; those without follow.
    expect(made.shifts.map((x: { title: string; startsAt: string | null }) => [x.title, x.startsAt === null])).toEqual([['Afternoon', false], ['Bring a tarp', true]])
    const tarp = made.shifts[1].id
    const hours = async (member: number) => Number((await t.db.selectFrom('tally_entry').select('amount').where('event_id', '=', sale).where('member_id', '=', member).where('requirement_id', '=', 'chiefscoutsawardcp.C3').executeTakeFirst())?.amount ?? 0)
    const before = await hours(kim)
    const note = (who: string, member: number, text?: string) => t.as(who, 'PUT', `/api/events/${sale}/shifts/${tarp}/members/${member}`, { on: true, ...(text !== undefined ? { note: text } : {}) })
    expect((await note('mum@example.com', kim, ' I can bring two ')).json().shifts[1].people).toEqual([{ memberId: kim, name: 'Kim T', note: 'I can bring two' }])
    // Signing up again without a note leaves it; with one, changes it. A full slot is full.
    expect((await note('mum@example.com', kim)).json().shifts[1].people[0].note).toBe('I can bring two')
    expect((await note('mum@example.com', kim, 'Blue one')).json().shifts[1].people[0].note).toBe('Blue one')
    expect((await note('dad@example.com', lee, 'Me too')).statusCode).toBe(409)
    expect((await note('mum@example.com', kim, 'x'.repeat(121))).statusCode).toBe(400)
    // Another family sees that it is taken, not by whom or the note.
    expect((await get('dad@example.com')).shifts[1]).toMatchObject({ taken: 1, people: [] })
    // Something to bring has no hours.
    expect(await hours(kim)).toBe(before)
  })
})
