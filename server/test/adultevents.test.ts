// Events for adults (parents and Scouters, no youth), whom a place on a sign-up sheet is for, and what
// the home page asks about them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number
let earth: number
let camp: number
beforeAll(async () => {
  t = await setup('adultevents')
  await t.person('leader@example.com', 'leader')
  await t.person('mum@example.com', 'parent')
  kim = (await t.db.insertInto('member').values({ first_name: 'Kim', last_name: 'Tran', kind: 'youth', role: 'scout' } as never).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'mum@example.com' }).execute()
  const kid = await t.person('kim@example.com', 'youth')
  await t.db.updateTable('person').set({ member_id: kim }).where('id', '=', kid).execute()
  const soon = new Date(Date.now() + 3 * 86400000)
  earth = (await t.db.insertInto('event').values({ title: 'Earth Day recycling', starts_at: soon, sections: [3], adults_only: true, guests_allowed: true, signups_open: true } as never).returning('id').executeTakeFirstOrThrow()).id
  camp = (await t.db.insertInto('event').values({ title: 'Camp', starts_at: soon, sections: [3], signups_open: true } as never).returning('id').executeTakeFirstOrThrow()).id
})
afterAll(async () => t?.close())

describe('an event for adults', () => {
  it('is hidden from youth and shown to parents, who are asked for themselves', async () => {
    const titles = async (who: string) => (await t.as(who, 'GET', '/api/events')).json().map((e: { title: string }) => e.title)
    expect(await titles('kim@example.com')).not.toContain('Earth Day recycling')
    expect(await titles('mum@example.com')).toContain('Earth Day recycling')
    expect((await t.as('kim@example.com', 'GET', `/api/events/${earth}`)).statusCode).toBe(404)
    const seen = (await t.as('mum@example.com', 'GET', `/api/events/${earth}`)).json()
    expect(seen).toMatchObject({ adultsOnly: true, mine: [{ memberId: 0, firstName: 'mum', answer: null }] })
    expect((await t.as('mum@example.com', 'GET', '/api/home')).json().adultEvents).toMatchObject([{ eventId: earth }])
    expect((await t.as('kim@example.com', 'GET', '/api/home')).json().adultEvents).toEqual([])
  })
  it('takes a parent’s own answer, with guests, and never a youth’s', async () => {
    expect((await t.as('kim@example.com', 'POST', '/api/me/record', {})).statusCode).toBe(403)
    const { memberId } = (await t.as('mum@example.com', 'POST', '/api/me/record', {})).json()
    expect((await t.as('mum@example.com', 'POST', '/api/me/record', {})).json().memberId).toBe(memberId)
    expect(await t.db.selectFrom('member').select(['kind', 'first_name']).where('id', '=', memberId).executeTakeFirstOrThrow()).toEqual({ kind: 'parent', first_name: 'mum' })
    expect((await t.as('mum@example.com', 'PUT', `/api/events/${earth}/answers/${memberId}`, { answer: 'yes', guests: 2 })).statusCode).toBe(204)
    expect((await t.as('mum@example.com', 'PUT', `/api/events/${earth}/answers/${kim}`, { answer: 'yes' })).statusCode).toBe(409)
    const seen = (await t.as('mum@example.com', 'GET', `/api/events/${earth}`)).json()
    expect(seen.mine).toEqual([{ memberId, firstName: 'mum', answer: 'yes', guests: 2, attended: false }])
    expect((await t.as('mum@example.com', 'GET', '/api/home')).json().adultEvents).toEqual([])
    // Her own record is not asked about the youth's camp.
    expect((await t.as('mum@example.com', 'GET', `/api/events/${camp}`)).json().mine.map((m: { memberId: number }) => m.memberId)).toEqual([kim])
    const people = (await t.as('leader@example.com', 'GET', `/api/events/${earth}`)).json().people
    expect(people).toMatchObject([{ memberId, kind: 'parent', answer: 'yes', guests: 2 }])
  })
})

describe('a place on a sign-up sheet', () => {
  it('can be for adults or for youth, and shows on the home page while one is open', async () => {
    const saved = await t.as('leader@example.com', 'PUT', `/api/events/${camp}/shifts`, { hoursCount: false, shifts: [{ title: 'Drive 3 scouts', startsAt: null, endsAt: null, wanted: 2, for: 'adults' }, { title: 'Carry the flag', startsAt: null, endsAt: null, wanted: 1, for: 'youth' }] })
    expect(saved.statusCode).toBe(200)
    const [drive, flag] = saved.json().shifts
    expect([drive.for, flag.for]).toEqual(['adults', 'youth'])
    const mum = (await t.db.selectFrom('person').select('member_id').where('email', '=', 'mum@example.com').executeTakeFirstOrThrow()).member_id!
    expect((await t.as('mum@example.com', 'GET', '/api/home')).json().sheets).toMatchObject([{ eventId: camp, open: 2, first: [{ title: 'Drive 3 scouts', left: 2 }, { title: 'Carry the flag', left: 1 }] }])
    expect((await t.as('kim@example.com', 'GET', '/api/home')).json().sheets).toMatchObject([{ eventId: camp, open: 1, first: [{ title: 'Carry the flag', left: 1 }] }])
    const sign = (shift: number, member: number) => t.as('mum@example.com', 'PUT', `/api/events/${camp}/shifts/${shift}/members/${member}`, { on: true }).then((r) => r.statusCode)
    expect(await sign(drive.id, kim)).toBe(409)
    expect(await sign(flag.id, mum)).toBe(409)
    expect(await sign(drive.id, mum)).toBe(200)
    // Once one of the family is on the sheet, the home page stops asking.
    expect((await t.as('mum@example.com', 'GET', '/api/home')).json().sheets).toEqual([])
  })
})

describe('an adult’s own record', () => {
  it('takes the name they give, and is found again under their address', async () => {
    await t.person('dad@example.com', 'parent')
    await t.db.updateTable('person').set({ name: 'Parent of Kim' }).where('email', '=', 'dad@example.com').execute()
    const { memberId } = (await t.as('dad@example.com', 'POST', '/api/me/record', { name: '  Sam   Tran ' })).json()
    expect(await t.db.selectFrom('member').select(['first_name', 'last_name', 'kind']).where('id', '=', memberId).executeTakeFirstOrThrow()).toEqual({ first_name: 'Sam', last_name: 'Tran', kind: 'parent' })
    expect((await t.db.selectFrom('person').select('name').where('email', '=', 'dad@example.com').executeTakeFirstOrThrow()).name).toBe('Sam Tran')
    // Unlinked (as when the record was made by a text answer before they ever signed in), it is found, not made twice.
    await t.db.updateTable('person').set({ member_id: null }).where('email', '=', 'dad@example.com').execute()
    expect((await t.as('dad@example.com', 'POST', '/api/me/record', {})).json().memberId).toBe(memberId)
  })
})

describe('the hours report', () => {
  it('counts an adult’s hours at the events they came to', async () => {
    const mum = (await t.db.selectFrom('person').select('member_id').where('email', '=', 'mum@example.com').executeTakeFirstOrThrow()).member_id!
    await t.db.updateTable('event').set({ service_hours: 3 }).where('id', '=', earth).execute()
    await t.db.insertInto('event_attendance').values({ event_id: earth, member_id: mum } as never).execute()
    const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
    const report = (await t.as('leader@example.com', 'GET', `/api/reports/tallies?from=${day(-1)}&to=${day(10)}`)).json()
    expect(report.adults).toEqual([{ memberId: mum, name: 'mum', events: 1, hours: 3 }])
  })
  it('is never announced to a youth\'s own address: the families are who is asked', async () => {
    await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'dad@example.com' }).execute()
    const sent = await t.as('leader@example.com', 'POST', '/api/messages', { audience: { kind: 'event_unanswered', eventId: earth }, urgent: false, inviteEventId: earth, subject: 'Are you coming?', body: 'Please say.', smsText: '' })
    expect(sent.statusCode).toBe(201)
    const to = (await t.db.selectFrom('message_delivery').select('email').where('message_id', '=', sent.json().id).execute()).map((w) => w.email)
    expect(to).toContain('dad@example.com')
    expect(to).not.toContain('kim@example.com')
  })
})
