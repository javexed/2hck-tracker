// The emergency list and the attendance report: who may see them, and what they hold.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let camp: number, kim: number, lee: number
beforeAll(async () => {
  t = await setup('reports')
  await t.person('full@example.com', 'leader', ['basic', 'private', 'schedule'])
  await t.person('basic@example.com', 'leader', ['basic'])
  // Every leader sees private details and money; a committee member given the roster alone does not.
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('mum@example.com', 'parent', [])
  const m = await t.db.insertInto('member').values([
    { first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout', private_details: t.seal.seal([{ kind: 'allergies', label: '', value: 'Peanuts' }, { kind: 'phone', label: 'Mum', value: '905-555-0100' }]) },
    { first_name: 'Lee', last_name: 'L', kind: 'youth', role: 'scout' },
  ]).returning('id').execute()
  ;[kim, lee] = [m[0]!.id, m[1]!.id]
  await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'mum@example.com' }).execute()
  camp = (await t.db.insertInto('event').values({ title: 'Camp', starts_at: new Date('2026-05-01T22:00:00Z'), ends_at: new Date('2026-05-03T16:00:00Z') }).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('event_signup').values([{ event_id: camp, member_id: kim, answer: 'yes' }, { event_id: camp, member_id: lee, answer: 'no' }]).execute()
  await t.db.insertInto('event_attendance').values({ event_id: camp, member_id: kim }).execute()
})
afterAll(async () => t?.close())

describe('the emergency list', () => {
  it('is only for leaders who may see private details, and each look is recorded', async () => {
    expect((await t.as('roster@example.com', 'GET', `/api/events/${camp}/emergency-list`)).statusCode).toBe(403)
    expect((await t.as('mum@example.com', 'GET', `/api/events/${camp}/emergency-list`)).statusCode).toBe(403)
    const list = (await t.as('full@example.com', 'GET', `/api/events/${camp}/emergency-list`)).json()
    expect(list.people).toHaveLength(1) // only those going
    expect(list.people[0]).toMatchObject({ name: 'Kim K', allergies: ['Peanuts'], phones: ['Mum: 905-555-0100'], familyEmails: ['mum@example.com'] })
    expect(await t.db.selectFrom('audit').select('action').where('action', '=', 'emergency list viewed').execute()).toHaveLength(1)
  })
})
describe('the attendance report', () => {
  it('counts who came, for leaders who see the roster', async () => {
    expect((await t.as('mum@example.com', 'GET', '/api/reports/attendance?from=2026-01-01&to=2026-12-31')).statusCode).toBe(403)
    const r = (await t.as('basic@example.com', 'GET', '/api/reports/attendance?from=2026-01-01&to=2026-12-31')).json()
    expect(r.events.map((e: { title: string }) => e.title)).toEqual(['Camp'])
    expect(r.members.map((m: { name: string; came: number[] }) => [m.name, m.came.length])).toEqual([['Kim K', 1], ['Lee L', 0]])
    expect((await t.as('basic@example.com', 'GET', '/api/reports/attendance?from=2027-01-01&to=2027-12-31')).json().events).toEqual([])
  })
})

describe('more reports', () => {
  it('list a counted requirement entry by entry, with the count as it stands', async () => {
    await t.db.insertInto('badge').values({ id: 'chief', name: 'Chief Scout', short_name: 'Chief', type: 'award', category: 'x' } as never).execute()
    await t.db.insertInto('requirement').values({ id: 'chief.C3', badge_id: 'chief', code: 'C3', text: 'Complete **30 hours**', position: 1, counts: true } as never).execute()
    await t.db.insertInto('tally_entry').values([
      { member_id: kim, requirement_id: 'chief.C3', kind: 'set', amount: 4, at: new Date('2025-10-01T16:00:00Z'), notes: 'carried over' },
      { member_id: kim, requirement_id: 'chief.C3', kind: 'add', amount: 2.5, at: new Date('2026-03-01T16:00:00Z'), notes: 'Food bank', event_id: camp },
    ]).execute()
    const r = (await t.as('basic@example.com', 'GET', '/api/reports/tallies?from=2026-01-01&to=2026-12-31')).json()
    expect(r.requirementId).toBe('chief.C3')
    expect(r.kinds).toEqual([{ requirementId: 'chief.C3', label: 'Chief Scout: Complete 30 hours' }])
    const k = r.members.find((m: { name: string }) => m.name === 'Kim K')
    expect(k).toMatchObject({ inRange: 2.5, total: 6.5, entries: [{ day: '2026-03-01', amount: 2.5, notes: 'Food bank', eventTitle: 'Camp' }] })
    expect((await t.as('mum@example.com', 'GET', '/api/reports/tallies?from=2026-01-01&to=2026-12-31')).statusCode).toBe(403)
  })
  it('list badges awarded between two dates', async () => {
    await t.db.insertInto('badge_award').values({ member_id: kim, badge_id: 'chief', at: new Date('2026-06-10T16:00:00Z') }).execute()
    const r = (await t.as('basic@example.com', 'GET', '/api/reports/awards?from=2026-06-01&to=2026-06-30')).json()
    expect(r).toEqual([{ badgeId: 'chief', badgeName: 'Chief Scout', awards: [{ memberId: kim, name: 'Kim K', day: '2026-06-10', handedOut: false }] }])
    expect((await t.as('basic@example.com', 'GET', '/api/reports/awards?from=2026-07-01&to=2026-07-30')).json()).toEqual([])
  })
  it('add up money by member, for leaders who handle it', async () => {
    await t.person('money@example.com', 'leader', ['basic', 'money'])
    await t.db.updateTable('event').set({ cost_youth_cents: 5000 }).where('id', '=', camp).execute()
    await t.db.insertInto('payment').values({ member_id: kim, event_id: camp, cents: 2000, method: 'cash', on_day: '2026-04-20' }).execute()
    expect((await t.as('roster@example.com', 'GET', '/api/reports/money?from=2026-01-01&to=2026-12-31')).statusCode).toBe(403)
    expect((await t.as('money@example.com', 'GET', '/api/reports/money?from=2026-01-01&to=2026-12-31')).json()).toEqual([{ memberId: kim, name: 'Kim K', kind: 'youth', chargedCents: 5000, paidCents: 2000 }])
  })
})
