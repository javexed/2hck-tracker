// The badge box: stock, awards waiting to be handed out, what to order.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number, lee: number
beforeAll(async () => {
  t = await setup('inventory')
  await t.person('badges@example.com', 'leader', ['basic', 'badges'])
  await t.person('basic@example.com', 'leader', ['basic'])
  await t.db.insertInto('badge').values({ id: 'knots', name: 'Knots', short_name: 'Knots', type: 'badge', category: 'x' } as never).execute()
  const m = await t.db.insertInto('member').values([{ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }, { first_name: 'Lee', last_name: 'L', kind: 'youth', role: 'scout' }]).returning('id').execute()
  ;[kim, lee] = [m[0]!.id, m[1]!.id]
  await t.db.insertInto('badge_award').values([{ member_id: kim, badge_id: 'knots', at: new Date('2026-10-01') }, { member_id: lee, badge_id: 'knots', at: new Date('2026-11-01') }]).execute()
})
afterAll(async () => t?.close())
const knots = (inv: { badges: { badgeId: string }[] }) => inv.badges.find((b) => b.badgeId === 'knots')

describe('the badge box', () => {
  it('is for leaders who sign off badges', async () => {
    expect((await t.as('basic@example.com', 'GET', '/api/inventory')).statusCode).toBe(403)
  })
  it('shows what is owed and what to order', async () => {
    const inv = (await t.as('badges@example.com', 'GET', '/api/inventory')).json()
    expect(knots(inv)).toMatchObject({ onHand: 0, owed: 2, handedOut: 0, toOrder: 2 })
    const counted = (await t.as('badges@example.com', 'PUT', '/api/inventory/knots', { onHand: 1, minimum: 2 })).json()
    expect(knots(counted)).toMatchObject({ onHand: 1, owed: 2, toOrder: 3 })
    // The one in the box goes to whoever has waited longest.
    expect(counted.waiting.map((w: { name: string; inStock: boolean }) => [w.name, w.inStock])).toEqual([['Kim K', true], ['Lee L', false]])
  })
  it('takes a handed-out badge from the box, and puts it back if that was a mistake', async () => {
    const after = (await t.as('badges@example.com', 'POST', '/api/inventory/hand-out', { on: '2026-12-01', awards: [{ memberId: kim, badgeId: 'knots' }] })).json()
    expect(knots(after)).toMatchObject({ onHand: 0, owed: 1, handedOut: 1, toOrder: 3 })
    // Handing the same one out again changes nothing.
    expect(knots((await t.as('badges@example.com', 'POST', '/api/inventory/hand-out', { on: '2026-12-01', awards: [{ memberId: kim, badgeId: 'knots' }] })).json())).toMatchObject({ onHand: 0, handedOut: 1 })
    expect(knots((await t.as('badges@example.com', 'POST', '/api/inventory/take-back', { memberId: kim, badgeId: 'knots' })).json())).toMatchObject({ onHand: 1, owed: 2, handedOut: 0 })
  })
})

describe('a hand-out', () => {
  it('shows when it was, and can be undone', async () => {
    const m = (await t.db.insertInto('member').values({ first_name: 'Undo', last_name: 'U', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()).id
    const badge = (await t.db.selectFrom('badge').select('id').limit(1).executeTakeFirstOrThrow()).id
    await t.db.insertInto('badge_award').values({ member_id: m, badge_id: badge, at: new Date(), recorded_by: 'A Leader' }).execute()
    const who = (await t.db.selectFrom('person').innerJoin('permission', 'permission.person_id', 'person.id').select('person.email').where('permission.permission', '=', 'badges').where('person.role', '=', 'leader').executeTakeFirstOrThrow()).email
    const today = new Date().toISOString().slice(0, 10)
    const out = (await t.as(who, 'POST', '/api/inventory/hand-out', { on: today, awards: [{ memberId: m, badgeId: badge }] })).json()
    expect(out.recent.find((r: { memberId: number }) => r.memberId === m)).toMatchObject({ badgeId: badge, handedOn: today })
    const back = (await t.as(who, 'POST', '/api/inventory/take-back', { memberId: m, badgeId: badge })).json()
    expect(back.recent.some((r: { memberId: number }) => r.memberId === m)).toBe(false)
    expect(back.waiting.some((w: { memberId: number }) => w.memberId === m)).toBe(true)
  })
})
