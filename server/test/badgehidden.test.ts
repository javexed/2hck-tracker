// A section chooses which badges its list shows; Scouter training is not shown to families.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
beforeAll(async () => {
  t = await setup('badgehidden')
  await t.person('leader@example.com', 'leader')
  await t.person('committee@example.com', 'committee', ['basic'])
  await t.person('parent@example.com', 'parent')
  await t.db.insertInto('badge').values([
    { id: 'seeonee', name: 'Seeonee Award', short_name: 'Seeonee', type: 'Linking', sections: [3] },
    { id: 'camping', name: 'Camping', short_name: 'Camping', type: 'Personal', sections: [3] },
    { id: 'woodbadge', name: 'WB2 - Camping Skills', short_name: 'WB2', type: 'Other', sections: [3] },
    { id: 'ourown', name: 'Our own', short_name: 'Own', type: 'Other', troop_made: true, sections: [3] },
    { id: 'cubsonly', name: 'Cubs only', short_name: 'Cubs', type: 'Personal', sections: [2] },
  ] as never).execute()
})
afterAll(async () => t?.close())
const ids = async (who: string, q = '') => (await t.as(who, 'GET', `/api/badges${q}`)).json().map((b: { id: string }) => b.id).sort()

describe('the section\'s badge list', () => {
  it('leaves Scouter training out for families, but not the section\'s own badges', async () => {
    expect(await ids('leader@example.com')).toEqual(['camping', 'ourown', 'seeonee', 'woodbadge'])
    expect(await ids('parent@example.com')).toEqual(['camping', 'ourown', 'seeonee'])
    // Nor by following a link to it.
    expect((await t.as('parent@example.com', 'GET', '/api/badges/woodbadge')).statusCode).toBe(404)
    expect((await t.as('parent@example.com', 'GET', '/api/badges/ourown')).statusCode).toBe(200)
    expect((await t.as('leader@example.com', 'GET', '/api/badges/woodbadge')).statusCode).toBe(200)
  })
  it('keeps patrols to the section in view: another section\'s cannot be renamed, removed or filled from here', async () => {
    const lair = await t.db.insertInto('patrol').values({ name: 'Red Lair', section_id: 2 } as never).returning('id').executeTakeFirstOrThrow()
    const own = (await t.as('leader@example.com', 'POST', '/api/patrols', { name: 'Owls' })).json()
    const kid = await t.db.insertInto('member').values({ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' } as never).returning('id').executeTakeFirstOrThrow()
    expect((await t.as('leader@example.com', 'PUT', `/api/patrols/${lair.id}`, { name: 'Taken' })).statusCode).toBe(404)
    expect((await t.as('leader@example.com', 'DELETE', `/api/patrols/${lair.id}`)).statusCode).toBe(404)
    expect((await t.as('leader@example.com', 'PUT', `/api/patrols/${lair.id}/members/${kid.id}`)).statusCode).toBe(404)
    expect((await t.as('leader@example.com', 'PUT', `/api/patrols/${own.id}/members/${kid.id}`)).statusCode).toBe(204)
    expect((await t.db.selectFrom('patrol').select('name').where('id', '=', lair.id).executeTakeFirstOrThrow()).name).toBe('Red Lair')
  })
  it('hides what the section chooses, for everyone, and can show it again', async () => {
    expect((await t.as('parent@example.com', 'PUT', '/api/badges/hidden', { ids: ['seeonee'], hidden: true })).statusCode).toBe(403)
    expect((await t.as('committee@example.com', 'PUT', '/api/badges/hidden', { ids: ['seeonee'], hidden: true })).statusCode).toBe(403)
    // Another section's badge is not this section's to hide.
    expect((await t.as('leader@example.com', 'PUT', '/api/badges/hidden', { ids: ['seeonee', 'cubsonly'], hidden: true })).statusCode).toBe(204)
    expect(await t.db.selectFrom('badge_hidden').select(['section_id', 'badge_id']).execute()).toEqual([{ section_id: 3, badge_id: 'seeonee' }])
    expect(await ids('leader@example.com')).toEqual(['camping', 'ourown', 'woodbadge'])
    expect(await ids('parent@example.com')).toEqual(['camping', 'ourown'])
    expect(await ids('leader@example.com', '?hidden=true')).toEqual(['seeonee'])
    expect((await t.as('parent@example.com', 'GET', '/api/badges?hidden=true')).statusCode).toBe(403)
    // The badge itself is still there for a link to it, and for whoever holds it.
    expect((await t.as('leader@example.com', 'GET', '/api/badges/seeonee')).statusCode).toBe(200)
    expect((await t.as('leader@example.com', 'PUT', '/api/badges/hidden', { ids: ['seeonee'], hidden: false })).statusCode).toBe(204)
    expect(await ids('parent@example.com')).toEqual(['camping', 'ourown', 'seeonee'])
  })
})
