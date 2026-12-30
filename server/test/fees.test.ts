// Fees: who owes what, and who may see and record payments.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let ana: number, ben: number, cam: number, camp: number, cancelled: number

beforeAll(async () => {
  t = await setup('fees')
  await t.person('treasurer@example.com', 'leader', ['basic', 'money'])
  await t.person('leader@example.com', 'committee', ['basic', 'schedule']) // every leader handles money; a committee member without "money" does not
  await t.person('parent@example.com', 'parent')
  const m = await t.db.insertInto('member').values([
    { first_name: 'Ana', last_name: 'A', kind: 'youth', role: 'scout' },
    { first_name: 'Ben', last_name: 'B', kind: 'youth', role: 'scout' },
    { first_name: 'Cam', last_name: 'C', kind: 'leader', role: 'scouter' },
  ]).returning('id').execute()
  ;[ana, ben, cam] = m.map((x) => x.id) as [number, number, number]
  await t.db.insertInto('member_viewer').values({ member_id: ana, email: 'parent@example.com' }).execute()
  const e = await t.db.insertInto('event').values([
    { title: 'Camp', starts_at: new Date('2026-02-06T23:00:00Z'), cost_youth_cents: 8000, cost_leader_cents: 4000, cost_guest_cents: 1500 },
    { title: 'Off', starts_at: new Date('2026-03-06T23:00:00Z'), cost_youth_cents: 5000, status: 'cancelled' },
  ]).returning('id').execute()
  ;[camp, cancelled] = e.map((x) => x.id) as [number, number]
  await t.db.insertInto('event_signup').values([
    { event_id: camp, member_id: ana, answer: 'yes', guests: 2 },
    { event_id: camp, member_id: ben, answer: 'no' },
    { event_id: camp, member_id: cam, answer: 'yes' },
    { event_id: cancelled, member_id: ana, answer: 'yes' },
  ]).execute()
  await t.db.insertInto('event_attendance').values({ event_id: camp, member_id: ben }).execute()
})
afterAll(async () => t?.close())

describe('fees', () => {
  it('charge those who said yes or came, guests at the guest price, leaders the leader price, nothing for cancelled events', async () => {
    const f = (await t.as('treasurer@example.com', 'GET', `/api/events/${camp}/fees`)).json()
    expect(f.people.map((p: { firstName: string; owedCents: number }) => [p.firstName, p.owedCents])).toEqual([['Ana', 8000 + 2 * 1500], ['Ben', 8000], ['Cam', 4000]])
    expect((await t.as('treasurer@example.com', 'GET', `/api/events/${cancelled}/fees`)).json().people).toEqual([])
  })
  it('record payments and refunds, and own prices, for leaders with "money" only', async () => {
    const pay = { memberId: ana, eventId: camp, cents: 5000, method: 'etransfer', deposit: true, onDay: '2026-01-20', notes: '' }
    expect((await t.as('leader@example.com', 'POST', '/api/payments', pay)).statusCode).toBe(403)
    expect((await t.as('parent@example.com', 'POST', '/api/payments', pay)).statusCode).toBe(403)
    expect((await t.as('treasurer@example.com', 'POST', '/api/payments', pay)).statusCode).toBe(201)
    expect((await t.as('treasurer@example.com', 'POST', '/api/payments', { ...pay, cents: 6000, deposit: false })).statusCode).toBe(201)
    const refund = await t.as('treasurer@example.com', 'POST', '/api/payments', { ...pay, cents: -500, method: 'cash', deposit: false })
    expect((await t.as('treasurer@example.com', 'PUT', `/api/events/${camp}/prices/${ben}`, { cents: 0 })).statusCode).toBe(204)
    expect((await t.as('leader@example.com', 'PUT', `/api/events/${camp}/prices/${ben}`, { cents: 0 })).statusCode).toBe(403)
    const balances = (await t.as('treasurer@example.com', 'GET', '/api/fees')).json()
    expect(balances.map((b: { firstName: string; owedCents: number; paidCents: number }) => [b.firstName, b.owedCents, b.paidCents])).toEqual([['Ana', 11000, 10500], ['Cam', 4000, 0]])
    expect((await t.as('treasurer@example.com', 'DELETE', `/api/payments/${refund.json().id}`)).statusCode).toBe(204)
    expect((await t.as('treasurer@example.com', 'GET', '/api/fees')).json().map((b: { firstName: string }) => b.firstName)).toEqual(['Cam'])
  })
  it('show a family its own youth only, without recording', async () => {
    const mine = (await t.as('parent@example.com', 'GET', `/api/members/${ana}/fees`)).json()
    expect([mine.balanceCents, mine.payments.length, mine.may.record, mine.events[0].title]).toEqual([0, 2, false, 'Camp'])
    expect((await t.as('parent@example.com', 'GET', `/api/members/${ben}/fees`)).statusCode).toBe(404)
    expect((await t.as('parent@example.com', 'GET', '/api/fees')).statusCode).toBe(403)
    expect((await t.as('leader@example.com', 'GET', `/api/members/${ana}/fees`)).statusCode).toBe(404)
  })
  it('keep a wallet: money in with no event, a fundraising credit, and a running balance', async () => {
    const m = (await t.db.insertInto('member').values({ first_name: 'Wal', last_name: 'Let', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.insertInto('event_signup').values({ event_id: camp, member_id: m, answer: 'yes' }).execute()
    const add = (cents: number, method: string, onDay: string) => t.as('treasurer@example.com', 'POST', '/api/payments', { memberId: m, eventId: null, cents, method, deposit: false, onDay, notes: '' })
    expect((await add(10000, 'etransfer', '2020-01-05')).statusCode).toBe(201)
    expect((await add(2500, 'credit', '2020-01-06')).statusCode).toBe(201)
    const f = (await t.as('treasurer@example.com', 'GET', `/api/members/${m}/fees`)).json()
    expect(f.statement.map((l: { cents: number; walletCents: number }) => [l.cents, l.walletCents])).toEqual([[10000, 10000], [2500, 12500], [-8000, 4500]])
    expect(f.balanceCents).toBe(-4500)
    expect(f.statement[1].label).toContain('Credit')
  })
})
