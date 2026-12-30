// The demo on the preview copy: made-up things ready to try, put back by a reset that takes away only what it made.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { keepDemo } from '../src/demo.js'
import { loadConfig } from '../src/config.js'

let t: Awaited<ReturnType<typeof setup>>
const count = async (table: 'event' | 'thread' | 'equipment' | 'equipment_loan' | 'event_shift' | 'ledger_entry' | 'event_proposal' | 'payment_account' | 'etransfer_notice') => Number((await t.db.selectFrom(table).select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow()).n)
beforeAll(async () => {
  t = await setup('demo', { demo: true, viewAs: true, messaging: 'test' })
  await t.person('kev@example.com', 'committee', ['tester'])
  await t.person('leader@example.com', 'leader')
  for (const [first, kind] of [['Ann', 'youth'], ['Bo', 'youth'], ['Cy', 'youth'], ['Di', 'youth'], ['Lee', 'leader']] as const)
    await t.db.insertInto('member').values({ first_name: first, last_name: 'T', kind, role: kind === 'youth' ? 'scout' : 'scouter' } as never).execute()
  // Something a tester made themselves: a reset leaves it alone.
  await t.db.insertInto('event').values({ title: 'Their own', starts_at: new Date(Date.now() + 86400000), sections: [3] } as never).execute()
})
afterAll(async () => t?.close())

describe('the demo', () => {
  it('cannot be switched on where real messages are sent', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', ACCESS_TEAM_DOMAIN: 'x', ACCESS_AUD: 'x', DATA_KEY: 'x', DEMO: 'on' })).toThrow(/preview copy only/)
  })
  it('makes a meeting that is on now, a camp with a sheet, things waiting, money and a seacan', async () => {
    await keepDemo(t.db)
    const d = (await t.as('leader@example.com', 'GET', '/api/demo')).json()
    expect([d.on, d.mayReset, !!d.meeting, !!d.camp, !!d.thread, !!d.proposal]).toEqual([true, false, true, true, true, true])
    const meeting = await t.db.selectFrom('event').select(['starts_at', 'ends_at']).where('id', '=', d.meeting).executeTakeFirstOrThrow()
    expect(meeting.starts_at.getTime() < Date.now() && meeting.ends_at!.getTime() > Date.now()).toBe(true)
    expect([await count('event'), await count('event_shift'), await count('thread'), await count('event_proposal'), await count('ledger_entry'), await count('equipment'), await count('equipment_loan')]).toEqual([5, 17, 1, 1, 3, 4, 2])
    // The pages that show it answer.
    expect((await t.as('leader@example.com', 'GET', `/api/events/${d.camp}/shifts`)).json().shifts.map((s: { title: string }) => s.title)).toContain('Bring a tarp')
    expect((await t.as('leader@example.com', 'GET', '/api/seacan')).json().loans.filter((l: { overdue: boolean }) => l.overdue).length).toBe(1)
    expect((await t.as('leader@example.com', 'GET', '/api/threads')).json().length).toBe(1)
    // Run again while the meeting is on: nothing is made twice.
    await keepDemo(t.db)
    expect(await count('event')).toBe(5)
  })
  it('is reset by a tester: the same things again, and what others made is left', async () => {
    expect((await t.as('leader@example.com', 'POST', '/api/demo/reset')).statusCode).toBe(403)
    const before = (await t.as('kev@example.com', 'GET', '/api/demo')).json()
    const after = (await t.as('kev@example.com', 'POST', '/api/demo/reset')).json()
    expect(after.camp).not.toBe(before.camp)
    expect([await count('event'), await count('event_shift'), await count('thread'), await count('equipment'), await count('equipment_loan')]).toEqual([5, 17, 1, 4, 2])
    // Before a step is tried: nothing is remade while it is all there, and the youth and family to try it as are named.
    expect((await t.as('leader@example.com', 'POST', '/api/demo/ready')).statusCode).toBe(403)
    const ready = (await t.as('kev@example.com', 'POST', '/api/demo/ready')).json()
    expect([ready.meeting, ready.camp, !!ready.youth, !!ready.sheet, !!ready.adults]).toEqual([after.meeting, after.camp, true, true, true])
    // The demo's events are open for answers, and a section with no way to pay gets a made-up e-transfer address, taken away again on reset.
    expect((await t.db.selectFrom('event').select('id').where('title', 'like', 'Demo:%').where('signups_open', '=', true).execute()).length).toBe(3)
    expect([await count('payment_account'), await count('etransfer_notice')]).toEqual([1, 1])
    expect((await t.db.selectFrom('event').select('title').where('title', '=', 'Their own').execute()).length).toBe(1)
  })
})
