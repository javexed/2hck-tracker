// The seacan: gear the Group shares. Senior Scouters and the Committee keep the list; any Scouter takes out and brings back.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const tent = { name: 'Dining shelter', quantity: 3, condition: 'good', location: 'Left wall', notes: '' }
beforeAll(async () => {
  t = await setup('seacan')
  await t.person('senior@example.com', 'leader')
  const id = await t.person('scouter@example.com', 'leader')
  await t.db.deleteFrom('permission').where('person_id', '=', id).execute()
  await t.person('committee@example.com', 'committee')
  await t.person('mum@example.com', 'parent')
  // A Scouter of the Cubs, signed in and on the roster there.
  const cub = await t.db.insertInto('member').values({ first_name: 'Cy', last_name: 'C', kind: 'leader', role: 'scouter', section_id: 2 } as never).returning('id').executeTakeFirstOrThrow()
  const p = await t.person('cubs@example.com', 'leader')
  await t.db.updateTable('person').set({ member_id: cub.id }).where('id', '=', p).execute()
})
afterAll(async () => t?.close())

describe('the seacan', () => {
  let item: number, loan: number
  it('is kept by Senior Scouters and the Committee, and seen by Scouters only', async () => {
    expect((await t.as('scouter@example.com', 'POST', '/api/seacan', tent)).statusCode).toBe(403)
    expect((await t.as('mum@example.com', 'GET', '/api/seacan')).statusCode).toBe(403)
    const made = await t.as('committee@example.com', 'POST', '/api/seacan', tent)
    expect(made.statusCode).toBe(201)
    item = made.json().items[0].id
    expect(made.json().items[0]).toMatchObject({ name: 'Dining shelter', quantity: 3, out: 0, owner: 'Group' })
    expect((await t.as('senior@example.com', 'PUT', `/api/seacan/${item}`, { ...tent, notes: 'Poles in the blue bag' })).json().items[0].notes).toBe('Poles in the blue bag')
    expect((await t.as('scouter@example.com', 'GET', '/api/seacan')).json().may).toEqual({ use: true, keep: false })
  })
  it('any Scouter takes some out for their section, never more than is left', async () => {
    const out = await t.as('cubs@example.com', 'POST', `/api/seacan/${item}/out`, { quantity: 2, purpose: 'Cub camp', dueOn: '2020-01-01' }, { 'x-section': '2' })
    expect(out.statusCode).toBe(200)
    expect(out.json().items[0].out).toBe(2)
    expect(out.json().loans[0]).toMatchObject({ name: 'Dining shelter', quantity: 2, section: 'Cubs', purpose: 'Cub camp', overdue: true, mine: true })
    loan = out.json().loans[0].id
    const more = await t.as('scouter@example.com', 'POST', `/api/seacan/${item}/out`, { quantity: 2, purpose: '', dueOn: null })
    expect([more.statusCode, more.json().error]).toEqual([409, 'Only 1 left in the seacan.'])
    expect((await t.as('senior@example.com', 'DELETE', `/api/seacan/${item}`)).statusCode).toBe(409)
  })
  it('is brought back by the section that took it or a keeper, with a note', async () => {
    // A plain Scouter of another section does not bring back the Cubs' loan.
    expect((await t.as('scouter@example.com', 'POST', `/api/seacan/loans/${loan}/in`, { note: '' })).statusCode).toBe(403)
    const back = await t.as('cubs@example.com', 'POST', `/api/seacan/loans/${loan}/in`, { note: 'One pole bent' }, { 'x-section': '2' })
    expect([back.json().loans.length, back.json().items[0].out]).toEqual([0, 0])
    expect((await t.db.selectFrom('equipment_loan').select(['return_note', 'returned_by']).executeTakeFirstOrThrow()).return_note).toBe('One pole bent')
    expect((await t.as('senior@example.com', 'DELETE', `/api/seacan/${item}`)).json().items).toEqual([])
  })
  it('a section puts its own gear in, and takes it back only when none is out', async () => {
    const stove = (await t.as('senior@example.com', 'POST', '/api/equipment', { name: 'Stove', quantity: 2, condition: 'good', location: '', notes: '' })).json().equipment[0]
    expect(stove.inSeacan).toBe(false)
    expect((await t.as('scouter@example.com', 'PUT', `/api/equipment/${stove.id}/seacan`, { in: true })).statusCode).toBe(403)
    expect((await t.as('senior@example.com', 'PUT', `/api/equipment/${stove.id}/seacan`, { in: true })).json().equipment[0].inSeacan).toBe(true)
    const seen = (await t.as('cubs@example.com', 'GET', '/api/seacan', undefined, { 'x-section': '2' })).json()
    expect(seen.items.map((i: { name: string; owner: string }) => [i.name, i.owner])).toEqual([['Stove', 'Scouts']])
    await t.as('cubs@example.com', 'POST', `/api/seacan/${stove.id}/out`, { quantity: 1, purpose: '', dueOn: null }, { 'x-section': '2' })
    expect((await t.as('senior@example.com', 'PUT', `/api/equipment/${stove.id}/seacan`, { in: false })).statusCode).toBe(409)
  })
})
