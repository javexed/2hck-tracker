// The badge box: stock, awards waiting to be handed out, what to order.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number, lee: number
beforeAll(async () => {
  t = await setup('inventory')
  await t.person('badges@example.com', 'leader', ['basic', 'badges'])
  await t.person('basic@example.com', 'committee', ['basic']) // a leader has every leader's permission; a committee member only what is ticked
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
describe('ready to award', () => {
  it('lists a youth with every requirement done, awards them together, and shows them on the wall chart', async () => {
    await t.db.insertInto('badge').values({ id: 'campingskills1', name: 'Camping Skills 1', short_name: 'Camping 1', type: 'oas', oas_skill: 'Camping Skills', oas_stage: 1, logic: '1&2', category: 'x' } as never).execute()
    await t.db.insertInto('requirement').values([{ id: 'campingskills1.1', badge_id: 'campingskills1', code: '1', text: 'a', position: 1 }, { id: 'campingskills1.2', badge_id: 'campingskills1', code: '2', text: 'b', position: 2 }]).execute()
    const mark = (member_id: number, requirement_id: string) => ({ member_id, requirement_id, state: 'done' as const, at: new Date(), recorded_by: 'x' })
    await t.db.insertInto('requirement_mark').values([mark(kim, 'campingskills1.1'), mark(kim, 'campingskills1.2'), mark(lee, 'campingskills1.1')] as never).execute()
    const inv = (await t.as('badges@example.com', 'GET', '/api/inventory')).json()
    expect(inv.ready).toEqual([{ memberId: kim, name: 'Kim K', badgeId: 'campingskills1', badgeName: 'Camping Skills 1' }])
    const body = { on: '2026-12-29', awards: inv.ready.map((r: { memberId: number; badgeId: string }) => ({ memberId: r.memberId, badgeId: r.badgeId })) }
    expect((await t.as('basic@example.com', 'POST', '/api/inventory/award', body)).statusCode).toBe(403)
    const after = (await t.as('badges@example.com', 'POST', '/api/inventory/award', body)).json()
    expect(after.ready).toEqual([])
    expect(after.waiting.some((w: { name: string; badgeId: string }) => w.name === 'Kim K' && w.badgeId === 'campingskills1')).toBe(true)
    const chart = (await t.as('basic@example.com', 'GET', '/api/reports/wallchart')).json()
    expect(chart.skills).toEqual(['Camping Skills'])
    expect(chart.youth.filter((y: { name: string }) => ['Kim K', 'Lee L'].includes(y.name)).map((y: { name: string; stages: number[] }) => [y.name, y.stages])).toEqual([['Kim K', [1]], ['Lee L', [0]]])
  })
})
