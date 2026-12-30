// The catalogue import and the badge routes, on a tiny made-up catalogue.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { importCatalogue } from '../src/import/catalogue.js'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const PNG = 'data:image/png;base64,iVBORw0KGgo='
const tables = {
  MetaData: {
    a: { badgeid: 'campingskills3', name: 'Camping Skills 3', shortname: 'Camping 3', type: 'Staged', programs: '1', requirements: '1&2&10' },
    b: { badgeid: 'chiefscoutsawardcp', name: "Chief Scout's Award", type: 'Award', programs: '1', requirements: 'A1&B2', purpose: 'The **top** award' },
    c: { badgeid: 'oldbadge', name: 'Old Badge', type: 'Challenge', programs: '0' },
    d: { badgeid: 'project_1', name: 'Food Drive', type: 'SDG Project', programs: '1', sdgs: ['sdg2zerohunger'] },
    e: { badgeid: 'northstar_troop', name: 'North Star Award', type: 'Linking', programs: '1', inventoryid: 'northstar_small' },
    f: { badgeid: 'religioninlife_troop', name: 'Religion in Life Emblem', type: 'Award', programs: '1', hasvariants: true },
  },
  Requirements: [
    { badgeid: 'campingskills3', requirementid: 'campingskills3.10', requirement: '10', description: 'Ten', weight: 100, extra: { tree: { ancestorids: ['campingskills2.9'], areaids: ['site'] } } },
    { badgeid: 'campingskills3', requirementid: 'campingskills3.2', requirement: '2', description: 'Two<detail>For leaders', weight: 100 },
    { badgeid: 'campingskills3', requirementid: 'campingskills3.1', requirement: '1', description: 'One', weight: 100 },
    { badgeid: 'chiefscoutsawardcp', requirementid: 'chiefscoutsawardcp.A', requirement: 'A', description: 'Personal Progression', weight: 0 },
    { badgeid: 'chiefscoutsawardcp', requirementid: 'chiefscoutsawardcp.A1', requirement: 'A1', description: 'Do these', weight: 100, subreqlogic: 'requirement:chiefscoutsawardcp.A1a' },
    { badgeid: 'chiefscoutsawardcp', requirementid: 'chiefscoutsawardcp.A1a', requirement: 'A1a', description: 'Review', weight: 100 },
    { badgeid: 'oldbadge', requirementid: 'oldbadge.1', requirement: '1', description: 'Old', weight: 100 },
  ],
  Images: { campingskills3: PNG, oldbadge: PNG, northstar_small: PNG, religioninlife_troop_1: PNG, sdg2zerohunger: PNG },
}

beforeAll(async () => {
  t = await setup('badges')
  await t.person('parent@example.com', 'parent')
})
afterAll(async () => t?.close())

describe('the catalogue import', () => {
  it('takes Canadian Path badges and leaves the classic program out', async () => {
    expect(await importCatalogue(t.db, tables)).toEqual({ badges: 5, requirements: 6, images: 4 })
    expect(await importCatalogue(t.db, tables)).toEqual({ badges: 5, requirements: 6, images: 4 }) // again: updates, no copies
    expect(await t.db.selectFrom('badge').select('id').where('id', '=', 'oldbadge').executeTakeFirst()).toBeUndefined()
  })
  it('knows OAS skill and stage, and troop projects', async () => {
    const camping = await t.db.selectFrom('badge').selectAll().where('id', '=', 'campingskills3').executeTakeFirstOrThrow()
    expect([camping.oas_skill, camping.oas_stage, camping.troop_made]).toEqual(['Camping Skills', 3, false])
    expect((await t.db.selectFrom('badge').select('troop_made').where('id', '=', 'project_1').executeTakeFirstOrThrow()).troop_made).toBe(true)
  })
})

describe('badge routes', () => {
  it('list badges for anyone signed in, a parent too', async () => {
    const res = await t.as('parent@example.com', 'GET', '/api/badges')
    expect(res.statusCode).toBe(200)
    expect(res.json().map((b: { id: string }) => b.id).sort()).toEqual(['campingskills3', 'chiefscoutsawardcp', 'northstar_troop', 'project_1', 'religioninlife_troop'])
  })
  it('give requirements in reading order, guidance apart, headings marked', async () => {
    const camping = (await t.as('parent@example.com', 'GET', '/api/badges/campingskills3')).json()
    expect(camping.requirements.map((r: { code: string }) => r.code)).toEqual(['1', '2', '10'])
    expect(camping.requirements[1]).toMatchObject({ text: 'Two', detail: 'For leaders' })
    const cs = (await t.as('parent@example.com', 'GET', '/api/badges/chiefscoutsawardcp')).json()
    expect(cs.requirements.map((r: { code: string; counts: boolean }) => [r.code, r.counts])).toEqual([['A', false], ['A1', true], ['A1a', true]])
  })
  it('serve the picture, and 404 for what is not there', async () => {
    const img = await t.as('parent@example.com', 'GET', '/api/badges/campingskills3/image')
    expect([img.statusCode, img.headers['content-type']]).toEqual([200, 'image/png'])
    for (const id of ['project_1', 'northstar_troop', 'religioninlife_troop']) expect((await t.as('parent@example.com', 'GET', `/api/badges/${id}/image`)).statusCode).toBe(200)
    expect((await t.as('parent@example.com', 'GET', '/api/badges/chiefscoutsawardcp/image')).statusCode).toBe(404)
    expect((await t.as('parent@example.com', 'GET', '/api/badges/oldbadge')).statusCode).toBe(404)
    expect((await t.as('parent@example.com', 'GET', '/api/badges/..%2Fetc')).statusCode).toBe(400)
  })
})

describe('troop badges', () => {
  it('are added and changed by leaders who sign off badges, and count like any other', async () => {
    await t.person('maker@example.com', 'leader', ['basic', 'badges'])
    await t.person('plain2@example.com', 'committee', ['basic'])
    const input = { name: ' Knot Master ', purpose: 'Six knots, tied blind.', requirements: [{ text: 'Reef knot' }, { text: 'Bowline' }] }
    expect((await t.as('plain2@example.com', 'POST', '/api/badges', input)).statusCode).toBe(403)
    const id = (await t.as('maker@example.com', 'POST', '/api/badges', input)).json().id as string
    const made = (await t.as('plain2@example.com', 'GET', `/api/badges/${id}`)).json()
    expect(made).toMatchObject({ name: 'Knot Master', troopMade: true, logic: '1&2', mayEdit: false, retired: false })
    expect(made.requirements.map((r: { code: string; text: string }) => [r.code, r.text])).toEqual([['1', 'Reef knot'], ['2', 'Bowline']])
    expect((await t.as('maker@example.com', 'GET', `/api/badges/${id}`)).json().mayEdit).toBe(true)

    // Scouts Canada's own badges are not changed here.
    expect((await t.as('maker@example.com', 'PUT', '/api/badges/campingskills3', input)).statusCode).toBe(404)

    // A scout does the first; it can then be reworded and moved, but not removed.
    const m = (await t.db.insertInto('member').values({ first_name: 'Kit', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.insertInto('requirement_mark').values({ member_id: m, requirement_id: `${id}.1`, state: 'done', at: new Date() }).execute()
    expect((await t.as('maker@example.com', 'PUT', `/api/badges/${id}`, { ...input, requirements: [{ id: `${id}.2`, text: 'Bowline' }] })).statusCode).toBe(409)
    expect((await t.as('maker@example.com', 'PUT', `/api/badges/${id}`, { ...input, requirements: [{ text: 'Clove hitch' }, { id: `${id}.1`, text: 'Reef knot, behind the back' }] })).statusCode).toBe(200)
    const after = (await t.as('maker@example.com', 'GET', `/api/badges/${id}`)).json()
    expect(after.requirements.map((r: { code: string; text: string }) => [r.code, r.text])).toEqual([['1', 'Clove hitch'], ['2', 'Reef knot, behind the back']])
    expect(after.requirements.map((r: { id: string }) => r.id)).toEqual([`${id}.3`, `${id}.1`])
    expect(after.logic).toBe('1&2')
    expect((await t.as('maker@example.com', 'GET', `/api/members/${m}/badges/${id}`)).json()).toMatchObject({ complete: false })

    // No longer used: gone from the list, still there by its link.
    expect((await t.as('maker@example.com', 'PUT', `/api/badges/${id}`, { name: 'Knot Master', purpose: '', retired: true, requirements: after.requirements.map((r: { id: string; text: string }) => ({ id: r.id, text: r.text })) })).statusCode).toBe(200)
    expect((await t.as('maker@example.com', 'GET', '/api/badges')).json().some((b: { id: string }) => b.id === id)).toBe(false)
    expect((await t.as('maker@example.com', 'GET', `/api/badges/${id}`)).json().retired).toBe(true)
  })
})

describe('Scouter training', () => {
  it('is left off the list for families and youth, and shown to leaders; a troop\'s own badge of that type is for everyone', async () => {
    await t.person('scout@example.com', 'youth')
    await t.person('scouter@example.com', 'leader')
    await t.db.insertInto('badge').values([
      { id: 'woodbadge1', name: 'Wood Badge I', short_name: 'Wood Badge I', type: 'Other' },
      { id: 'troopspirit', name: 'Troop Spirit', short_name: 'Spirit', type: 'Other', troop_made: true },
    ]).execute()
    const ids = async (who: string) => (await t.as(who, 'GET', '/api/badges')).json().map((b: { id: string }) => b.id)
    for (const who of ['parent@example.com', 'scout@example.com']) {
      expect(await ids(who)).toContain('troopspirit')
      expect(await ids(who)).toContain('campingskills3')
      expect(await ids(who)).not.toContain('woodbadge1')
    }
    expect(await ids('scouter@example.com')).toEqual(expect.arrayContaining(['woodbadge1', 'troopspirit', 'campingskills3']))
  })
})
