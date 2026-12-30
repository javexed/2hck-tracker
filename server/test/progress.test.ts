// Progress routes: who sees them, and what they add up to.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { importCatalogue } from '../src/import/catalogue.js'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let mine: number
let other: number
const at = new Date('2026-03-01T12:00:00Z')

beforeAll(async () => {
  t = await setup('progress')
  await importCatalogue(t.db, {
    MetaData: [
      { badgeid: 'campingskills1', name: 'Camping Skills 1', type: 'Staged', programs: '1', requirements: '1&2' },
      { badgeid: 'campingskills2', name: 'Camping Skills 2', type: 'Staged', programs: '1', requirements: '1&2&3' },
      { badgeid: 'chiefscoutsawardcp', name: "Chief Scout's Award", type: 'Award', programs: '1', requirements: 'C3' },
    ],
    Requirements: [
      { badgeid: 'campingskills1', requirementid: 'campingskills1.1', requirement: '1', description: 'a', weight: 100 },
      { badgeid: 'campingskills1', requirementid: 'campingskills1.2', requirement: '2', description: 'b', weight: 100 },
      { badgeid: 'campingskills2', requirementid: 'campingskills2.1', requirement: '1', description: 'c', weight: 100 },
      { badgeid: 'campingskills2', requirementid: 'campingskills2.2', requirement: '2', description: 'd', weight: 100 },
      { badgeid: 'campingskills2', requirementid: 'campingskills2.3', requirement: '3', description: 'e', weight: 100 },
      { badgeid: 'chiefscoutsawardcp', requirementid: 'chiefscoutsawardcp.C3', requirement: 'C3', description: '30 hours', weight: 100, autocompletion: 'tally:chiefscoutsawardcp.C3-30' },
    ],
  })
  await t.person('leader@example.com', 'leader', ['basic'])
  // Every leader signs off badges; a committee member given the roster alone does not.
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('badges@example.com', 'leader', ['basic', 'badges'])
  await t.person('parent@example.com', 'parent')
  ;[mine, other] = (await t.db.insertInto('member').values([
    { first_name: 'A', kind: 'youth', role: 'scout' }, { first_name: 'B', kind: 'youth', role: 'scout' },
  ]).returning('id').execute()).map((r) => r.id) as [number, number]
  await t.db.insertInto('member_viewer').values({ member_id: mine, email: 'parent@example.com' }).execute()
  await t.db.insertInto('badge_award').values({ member_id: mine, badge_id: 'campingskills1', at, recorded_by: 'A Leader' }).execute()
  await t.db.insertInto('requirement_mark').values([
    { member_id: mine, requirement_id: 'campingskills2.1', state: 'done', at, recorded_by: 'A Leader', notes: 'at camp' },
    { member_id: mine, requirement_id: 'campingskills2.2', state: 'ready', at },
  ]).execute()
  await t.db.insertInto('tally_entry').values([
    { member_id: mine, requirement_id: 'chiefscoutsawardcp.C3', kind: 'add', amount: 10, at },
    { member_id: mine, requirement_id: 'chiefscoutsawardcp.C3', kind: 'set', amount: 25, at: new Date('2026-04-01') },
    { member_id: mine, requirement_id: 'chiefscoutsawardcp.C3', kind: 'add', amount: 5, at: new Date('2026-05-01') },
  ]).execute()
})
afterAll(async () => t?.close())

describe('progress', () => {
  it('adds up: OAS stage reached and the next one under way, hours, the award complete by tally', async () => {
    const p = (await t.as('parent@example.com', 'GET', `/api/members/${mine}/progress`)).json()
    expect(p.oas).toEqual([{ skill: 'Camping Skills', stage: 1, next: { badgeId: 'campingskills2', stage: 2, done: 1, total: 3 } }])
    expect([p.stages, p.serviceHours]).toEqual([1, 30])
    // The section's top award is shown on its own, not among the other badges.
    expect(p.badges).toEqual([])
    expect(p.top).toMatchObject({ badgeId: 'chiefscoutsawardcp', complete: true, awardedAt: null })
  })
  it('tells how each requirement stands', async () => {
    const b = (await t.as('leader@example.com', 'GET', `/api/members/${mine}/badges/campingskills2`)).json()
    expect(b.requirements.map((r: { code: string; done: boolean; how: string | null }) => [r.code, r.done, r.how])).toEqual([['1', true, 'signed'], ['2', false, 'ready'], ['3', false, null]])
    expect(b.requirements[0].mark).toMatchObject({ recordedBy: 'A Leader', notes: 'at camp' })
  })
  it('is hidden from another family, as if there were no such member', async () => {
    expect((await t.as('parent@example.com', 'GET', `/api/members/${other}/progress`)).statusCode).toBe(404)
    expect((await t.as('parent@example.com', 'GET', `/api/members/${other}/badges/campingskills1`)).statusCode).toBe(404)
    expect((await t.as('leader@example.com', 'GET', `/api/members/${other}/progress`)).statusCode).toBe(200)
  })
})

describe('recording progress', () => {
  const mark = (who: string, id: number, req: string, state: 'done' | 'ready', notes = '') =>
    t.as(who, 'PUT', `/api/members/${id}/requirements/${req}`, { state, on: '2026-06-14', notes })

  it('lets a leader with "badges" sign off, and the rules follow', async () => {
    const res = await mark('badges@example.com', mine, 'campingskills2.3', 'done', 'at the June camp')
    expect(res.statusCode).toBe(200)
    const r3 = res.json().requirements.find((r: { code: string }) => r.code === '3')
    expect(r3).toMatchObject({ done: true, how: 'signed', mark: { recordedBy: 'badges', notes: 'at the June camp' } })
    expect(r3.mark.at.slice(0, 10)).toBe('2026-06-14')
    expect(res.json().may).toEqual({ signOff: true, markReady: true })
  })
  it('refuses a sign-off from a leader without "badges", or from a family', async () => {
    expect((await mark('roster@example.com', mine, 'campingskills2.2', 'done')).statusCode).toBe(403)
    expect((await mark('parent@example.com', mine, 'campingskills2.2', 'done')).statusCode).toBe(403)
  })
  it('lets a family mark its own youth ready, never over a sign-off, never another family\'s', async () => {
    expect((await mark('parent@example.com', mine, 'campingskills1.1', 'ready')).statusCode).toBe(200)
    expect((await mark('parent@example.com', mine, 'campingskills2.3', 'ready')).statusCode).toBe(409)
    expect((await mark('parent@example.com', other, 'campingskills1.1', 'ready')).statusCode).toBe(404)
  })
  it('lets a family take back its "ready", but not a leader\'s sign-off', async () => {
    expect((await t.as('parent@example.com', 'DELETE', `/api/members/${mine}/requirements/campingskills1.1`)).statusCode).toBe(200)
    expect((await t.as('parent@example.com', 'DELETE', `/api/members/${mine}/requirements/campingskills2.3`)).statusCode).toBe(403)
    const res = await t.as('badges@example.com', 'DELETE', `/api/members/${mine}/requirements/campingskills2.3`)
    expect(res.json().requirements.find((r: { code: string }) => r.code === '3').done).toBe(false)
  })
  it('awards and un-awards a badge', async () => {
    const res = await t.as('badges@example.com', 'PUT', `/api/members/${mine}/awards/campingskills2`, { on: '2026-06-20', notes: '' })
    expect(res.json()).toMatchObject({ complete: true, award: { recordedBy: 'badges' } })
    expect((await t.as('parent@example.com', 'DELETE', `/api/members/${mine}/awards/campingskills2`)).statusCode).toBe(403)
    expect((await t.as('badges@example.com', 'DELETE', `/api/members/${mine}/awards/campingskills2`)).json().award).toBeNull()
  })
  it('adds and removes tally entries', async () => {
    const add = await t.as('badges@example.com', 'POST', `/api/members/${mine}/tallies/chiefscoutsawardcp.C3`, { kind: 'add', amount: 2.5, on: '2026-06-01', notes: 'food drive' })
    const c3 = add.json().requirements[0]
    expect(c3.tally.total).toBe(32.5)
    const entry = c3.tally.entries.find((e: { notes: string }) => e.notes === 'food drive')
    const del = await t.as('badges@example.com', 'DELETE', `/api/members/${mine}/tallies/chiefscoutsawardcp.C3/${entry.id}`)
    expect(del.json().requirements[0].tally.total).toBe(30)
    expect((await t.as('roster@example.com', 'POST', `/api/members/${mine}/tallies/chiefscoutsawardcp.C3`, { kind: 'add', amount: 1, on: '2026-06-01', notes: '' })).statusCode).toBe(403)
  })
  it('writes every change to the audit log', async () => {
    const actions = (await t.db.selectFrom('audit').select('action').execute()).map((a) => a.action)
    for (const a of ['requirement signed off', 'requirement ready for review', 'ready for review removed', 'sign-off removed', 'badge awarded', 'award removed', 'tally entry added', 'tally entry removed'])
      expect(actions).toContain(a)
  })
})
