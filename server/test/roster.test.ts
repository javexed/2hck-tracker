// Who sees and changes the roster, and that private details stay sealed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let youthId: number
let otherYouthId: number

const scout = (first: string, extra: Record<string, unknown> = {}) => ({
  firstName: first, lastName: 'Tester', kind: 'youth', role: 'scout', patrolId: null, status: 'active',
  birthdate: '2012-05-01', joinedOn: '2024-09-10', leftOn: null, scoutingSince: '2019-09-01', membershipNumber: null, photoConsent: true,
  emails: [{ email: 'family@example.com', private: false }, { email: 'secret@example.com', private: true }], ...extra,
})
const details = [{ kind: 'allergies', label: 'Allergy', value: 'Peanuts' }]

beforeAll(async () => {
  t = await setup('roster')
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'private'])
  await t.person('basic@example.com', 'leader', ['basic'])
  // One level of leader: every leader sees the roster and private details. The commissioner and the committee have only what is ticked.
  await t.person('badges@example.com', 'committee', ['badges'])
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('parent@example.com', 'parent')
  const a = await t.as('admin@example.com', 'POST', '/api/members', scout('Alex', { privateDetails: details }))
  expect(a.statusCode).toBe(201)
  youthId = a.json().id
  otherYouthId = (await t.as('admin@example.com', 'POST', '/api/members', scout('Blake'))).json().id
  await t.db.insertInto('member_viewer').values({ member_id: youthId, email: 'parent@example.com' }).execute()
})
afterAll(async () => t?.close())

describe('the roster', () => {
  it('is all there for a leader who sees basic details', async () => {
    const res = await t.as('basic@example.com', 'GET', '/api/members')
    expect(res.json().map((m: { firstName: string }) => m.firstName).sort()).toEqual(['Alex', 'Blake'])
  })
  it('is empty for someone without basic details, and just their own youth for a parent', async () => {
    expect((await t.as('badges@example.com', 'GET', '/api/members')).json()).toEqual([])
    expect((await t.as('parent@example.com', 'GET', '/api/members')).json().map((m: { id: number }) => m.id)).toEqual([youthId])
  })
  it('hides another family\'s youth from a parent as if there were none', async () => {
    expect((await t.as('parent@example.com', 'GET', `/api/members/${otherYouthId}`)).statusCode).toBe(404)
  })
})

describe('private details', () => {
  it('are sealed in the database', async () => {
    const row = await t.db.selectFrom('member').select('private_details').where('id', '=', youthId).executeTakeFirstOrThrow()
    expect(row.private_details!.toString('latin1')).not.toContain('Peanuts')
    expect(t.seal.open(row.private_details!)).toEqual(details)
  })
  it('are shown to a leader with "private" and the youth\'s own family, and each look is logged', async () => {
    expect((await t.as('admin@example.com', 'GET', `/api/members/${youthId}`)).json().privateDetails).toEqual(details)
    expect((await t.as('parent@example.com', 'GET', `/api/members/${youthId}`)).json().privateDetails).toEqual(details)
    const looks = await t.db.selectFrom('audit').select('action').where('action', '=', 'private details viewed').execute()
    expect(looks.length).toBe(2)
  })
  it('are hidden from someone with only basic details, with the private address too; every leader sees them', async () => {
    const m = (await t.as('roster@example.com', 'GET', `/api/members/${youthId}`)).json()
    expect(m.privateDetails).toBeNull()
    expect(m.emails).toEqual([{ email: 'family@example.com', private: false }])
    const seen = (await t.as('basic@example.com', 'GET', `/api/members/${youthId}`)).json()
    expect(seen.privateDetails).toEqual(details)
    expect(seen.emails).toEqual([{ email: 'family@example.com', private: false }, { email: 'secret@example.com', private: true }])
  })
})

describe('changing the roster', () => {
  it('needs "administer"', async () => {
    expect((await t.as('basic@example.com', 'POST', '/api/members', scout('Casey'))).statusCode).toBe(403)
    expect((await t.as('parent@example.com', 'PUT', `/api/members/${youthId}`, scout('Alexandra'))).statusCode).toBe(403)
    expect((await t.as('basic@example.com', 'PUT', `/api/members/${youthId}`, scout('Alexandra'))).statusCode).toBe(403)
    for (const who of ['roster@example.com', 'parent@example.com']) expect((await t.as(who, 'POST', '/api/patrols', { name: 'Wolves' })).statusCode).toBe(403)
  })
  it('lets any leader name, rename and remove a patrol', async () => {
    const made = await t.as('basic@example.com', 'POST', '/api/patrols', { name: 'Foxes' })
    expect(made.statusCode).toBe(201)
    const id = made.json().id
    expect((await t.as('roster@example.com', 'PUT', `/api/patrols/${id}`, { name: 'Hawks' })).statusCode).toBe(403)
    expect((await t.as('basic@example.com', 'PUT', `/api/patrols/${id}`, { name: 'Hawks' })).json()).toEqual({ id, name: 'Hawks' })
    expect((await t.as('roster@example.com', 'DELETE', `/api/patrols/${id}`)).statusCode).toBe(403)
    expect((await t.as('basic@example.com', 'DELETE', `/api/patrols/${id}`)).statusCode).toBe(204)
  })
  it('puts a youth in a patrol, and a patrol name is taken once', async () => {
    const patrol = (await t.as('admin@example.com', 'POST', '/api/patrols', { name: 'Wolves' })).json()
    expect((await t.as('admin@example.com', 'POST', '/api/patrols', { name: 'Wolves' })).statusCode).toBe(409)
    const res = await t.as('admin@example.com', 'PUT', `/api/members/${youthId}`, scout('Alex', { patrolId: patrol.id }))
    expect(res.json().patrolId).toBe(patrol.id)
    expect(res.json().privateDetails).toEqual(details) // left out of the change: unchanged
  })
  it('moves a member between patrols without the member form', async () => {
    const owls = (await t.as('admin@example.com', 'POST', '/api/patrols', { name: 'Owls' })).json()
    for (const who of ['roster@example.com', 'parent@example.com']) expect((await t.as(who, 'PUT', `/api/patrols/${owls.id}/members/${youthId}`)).statusCode).toBe(403)
    expect((await t.as('admin@example.com', 'PUT', `/api/patrols/99999/members/${youthId}`)).statusCode).toBe(404)
    expect((await t.as('admin@example.com', 'PUT', `/api/patrols/${owls.id}/members/${youthId}`)).statusCode).toBe(204)
    expect((await t.as('admin@example.com', 'GET', `/api/members/${youthId}`)).json().patrolId).toBe(owls.id)
    for (const who of ['roster@example.com', 'parent@example.com']) expect((await t.as(who, 'DELETE', `/api/members/${youthId}/patrol`)).statusCode).toBe(403)
    expect((await t.as('admin@example.com', 'DELETE', `/api/members/${youthId}/patrol`)).statusCode).toBe(204)
    expect((await t.as('admin@example.com', 'GET', `/api/members/${youthId}`)).json().patrolId).toBeNull()
    // Any leader moves people between patrols.
    expect((await t.as('basic@example.com', 'PUT', `/api/patrols/${owls.id}/members/${youthId}`)).statusCode).toBe(204)
    expect((await t.as('admin@example.com', 'GET', `/api/members/${youthId}`)).json().patrolId).toBe(owls.id)
    expect((await t.as('basic@example.com', 'DELETE', `/api/members/${youthId}/patrol`)).statusCode).toBe(204)
    expect((await t.as('admin@example.com', 'GET', `/api/members/${youthId}`)).json().patrolId).toBeNull()
  })
  it('refuses bad input', async () => {
    expect((await t.as('admin@example.com', 'POST', '/api/members', scout('', {}))).statusCode).toBe(400)
    expect((await t.as('admin@example.com', 'POST', '/api/members', scout('Dana', { birthdate: 'last May' }))).statusCode).toBe(400)
    expect((await t.as('admin@example.com', 'POST', '/api/members', scout('Dana', { role: 'king' }))).statusCode).toBe(400)
  })

describe('a parent', () => {
  it('changes their own youth\'s contact and health details, and nothing else', async () => {
    const m = await t.db.insertInto('member').values([{ first_name: 'Pat', last_name: 'P', kind: 'youth', role: 'scout' }, { first_name: 'Other', last_name: 'O', kind: 'youth', role: 'scout' }]).returning('id').execute()
    const [pat, other] = [m[0]!.id, m[1]!.id]
    await t.db.insertInto('member_viewer').values({ member_id: pat, email: 'patsmum@example.com' }).execute()
    await t.person('patsmum@example.com', 'parent', [])
    const kid = await t.person('pat@example.com', 'youth', [])
    await t.db.updateTable('person').set({ member_id: pat }).where('email', '=', 'pat@example.com').execute()
    void kid
    const body = { photoConsent: true, privateDetails: [{ kind: 'allergies', label: '', value: 'Bee stings' }, { kind: 'phone', label: 'Mum', value: ' ' }] }
    expect((await t.as('patsmum@example.com', 'GET', `/api/members/${pat}`)).json().familyEdit).toBe(true)
    const saved = await t.as('patsmum@example.com', 'PUT', `/api/members/${pat}/family-details`, body)
    expect(saved.statusCode).toBe(200)
    expect(saved.json()).toMatchObject({ firstName: 'Pat', photoConsent: true, privateDetails: [{ kind: 'allergies', value: 'Bee stings' }] })
    const row = await t.db.selectFrom('member').select('private_details').where('id', '=', pat).executeTakeFirstOrThrow()
    expect(row.private_details!.toString('latin1')).not.toContain('Bee')
    expect((await t.as('patsmum@example.com', 'PUT', `/api/members/${other}/family-details`, body)).statusCode).toBe(404)
    expect((await t.as('pat@example.com', 'PUT', `/api/members/${pat}/family-details`, body)).statusCode).toBe(404) // not the scout themself
    expect((await t.as('patsmum@example.com', 'PUT', `/api/members/${pat}`, {})).statusCode).not.toBe(200)
  })
})
})
