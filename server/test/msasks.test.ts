// Differences with MyScouts are asked about once, and again only when MyScouts says something else.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importMyScouts } from '../src/import/myscouts.js'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const ids: Record<string, number> = {}
const COLUMNS = ['Member_Number', 'First_Name', 'Last_name', 'Member_Type', 'Scouting_Role', 'Member_Status', 'ScoutingYear', 'Organization', 'Primary_Org_Flag', 'RenewedNextYear']
type Row = [number: string, first: string, role: string, status: string, org?: string]
/** A copy of MyScouts with these rows; loads it. */
async function load(rows: Row[]) {
  const dir = mkdtempSync(join(tmpdir(), 'msasks-'))
  const line = ([number, first, role, status, org = '1st Sample Troop']: Row) => [number, first, 'Asks', /scouter/i.test(role) ? 'Volunteer' : 'Participant', role, status, '2026-2027', org, 'Y', 'N'].join(',')
  writeFileSync(join(dir, 'MembershipListing.csv'), [COLUMNS.join(','), ...rows.map(line)].join('\n'))
  return importMyScouts(t.db, dir)
}
const open = async () => (await t.db.selectFrom('myscouts_decision').select(['kind', 'name', 'changed']).where('decided', 'is', null).orderBy('name').execute()).map((d) => [d.kind, d.name, d.changed])
const answer = async (name: string, action: 'leave' | 'inactive') => {
  const d = await t.db.selectFrom('myscouts_decision').select('id').where('name', '=', name).where('decided', 'is', null).executeTakeFirstOrThrow()
  const r = await t.as('it@example.com', 'POST', `/api/it/import/myscouts/decisions/${d.id}`, { action })
  expect(r.statusCode).toBe(200)
}

beforeAll(async () => {
  t = await setup('msasks')
  await t.person('it@example.com', 'leader', ['it'])
  for (const [first, number, kind, status] of [['Ann', '501', 'youth', 'active'], ['Bob', '502', 'leader', 'active'], ['Gil', '503', 'youth', 'withdrawn']] as const) {
    const m = await t.db.insertInto('member').values({ first_name: first, last_name: 'Asks', kind, role: kind === 'youth' ? 'scout' : 'scouter', membership_number: number, section_id: 3, status } as never).returning('id').executeTakeFirstOrThrow()
    await t.db.insertInto('member_section').values({ member_id: m.id, section_id: 3, st_id: null, role: 'scout', status, patrol_id: null, joined_on: null, left_on: null }).execute()
    ids[first] = m.id
  }
})
afterAll(async () => t?.close())

describe('what the import asks', () => {
  const first: Row[] = [['501', 'Ann', 'Scout', 'Active'], ['502', 'Bob', 'Scouter', 'Pending'], ['503', 'Gil', 'Scout', 'Active']]
  it('asks about someone who left here but is on the list, and a Scouter whose registration is not active', async () => {
    await load(first)
    expect(await open()).toEqual([['status', 'Bob Asks', ''], ['not_active', 'Gil Asks', '']])
  })
  it('does not ask again once answered, while MyScouts says the same', async () => {
    await answer('Bob Asks', 'leave')
    await answer('Gil Asks', 'leave')
    const report = await load(first)
    expect(await open()).toEqual([])
    expect(report.counts['to decide after loading']).toBeUndefined()
    // Nothing of theirs was changed by the load either.
    expect((await t.db.selectFrom('member').select('status').where('id', '=', ids.Gil!).executeTakeFirstOrThrow()).status).toBe('withdrawn')
    expect((await t.db.selectFrom('member').select('status').where('id', '=', ids.Bob!).executeTakeFirstOrThrow()).status).toBe('active')
  })
  it('asks again when MyScouts says something else, and says what changed', async () => {
    const report = await load([['501', 'Ann', 'Scout', 'Active'], ['502', 'Bob', 'Scouter', 'Not Renewed'], ['503', 'Gil', 'Scout', 'Active']])
    expect(await open()).toEqual([['status', 'Bob Asks', 'Asked again: registration was "Pending", now "Not Renewed" (last answered by it)']])
    expect(report.counts['asked again: MyScouts says something else now']).toBe(1)
    const says = (await t.as('it@example.com', 'GET', '/api/it/import/myscouts')).json().decisions[0].says
    expect(says).toBe('Active in the tracker, but MyScouts shows the registration as "Not Renewed" (Scouter). Asked again: registration was "Pending", now "Not Renewed" (last answered by it)')
  })
  it('lets "they have left" be the answer to a registration that is not active', async () => {
    await answer('Bob Asks', 'inactive')
    expect((await t.db.selectFrom('member').select('status').where('id', '=', ids.Bob!).executeTakeFirstOrThrow()).status).toBe('withdrawn')
  })
  it('forgets an answer once the difference is gone, so it is asked afresh if it comes back', async () => {
    // MyScouts caught up: Gil is off its list, Bob too.
    await load([['501', 'Ann', 'Scout', 'Active']])
    expect(await t.db.selectFrom('myscouts_decision').select('id').execute()).toEqual([])
    await load(first.filter((r) => r[1] !== 'Bob'))
    expect(await open()).toEqual([['not_active', 'Gil Asks', '']])
  })
  it('keeps an answer when a copy does not cover that section', async () => {
    await answer('Gil Asks', 'leave')
    await load([['601', 'Zed', 'Cub', 'Active', '1st Sample Pack']])
    expect((await t.db.selectFrom('myscouts_decision').select(['name', 'decided']).where('name', '=', 'Gil Asks').execute())).toEqual([{ name: 'Gil Asks', decided: 'left' }])
  })
})
