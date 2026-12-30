// The waiting list and uniform sizes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const entry = { firstName: 'Robin', lastName: 'R', birthdate: '2015-04-02', askedOn: '2026-11-01', contact: { name: 'Pat R', email: 'Pat@Example.com', phone: '905-555-0100' }, notes: 'Sibling in Cubs', status: 'waiting' }
beforeAll(async () => {
  t = await setup('waitlist')
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'private'])
  await t.person('roster@example.com', 'commissioner', ['administer', 'basic']) // manages the roster without private details: every leader sees those now
  await t.person('helper@example.com', 'leader', ['basic'])
  await t.person('parent@example.com', 'parent')
})
afterAll(async () => t?.close())

describe('the waiting list', () => {
  let id: number
  it('is kept by those who manage the roster, and the family\'s contact is for those who see private details', async () => {
    expect((await t.as('helper@example.com', 'POST', '/api/waitlist', entry)).statusCode).toBe(403)
    expect((await t.as('parent@example.com', 'GET', '/api/waitlist')).statusCode).toBe(403)
    const made = (await t.as('admin@example.com', 'POST', '/api/waitlist', entry)).json()
    id = made.entries[0].id
    expect(made.entries[0]).toMatchObject({ firstName: 'Robin', status: 'waiting', contact: { name: 'Pat R', email: 'pat@example.com', phone: '905-555-0100' } })
    const seen = (await t.as('helper@example.com', 'GET', '/api/waitlist')).json()
    expect(seen.entries[0]).toMatchObject({ firstName: 'Robin', contact: null })
    expect(seen.may.change).toBe(false)
    // Someone who manages the roster without seeing private details changes the entry and leaves the contact as it was.
    const { contact: _, ...rest } = entry
    expect((await t.as('roster@example.com', 'PUT', `/api/waitlist/${id}`, { ...rest, status: 'offered', contact: { name: 'x', email: 'x@example.com', phone: '' } })).json().entries[0]).toMatchObject({ status: 'offered', contact: null })
    expect((await t.as('admin@example.com', 'GET', '/api/waitlist')).json().entries[0].contact.email).toBe('pat@example.com')
    // Another section's list is its own.
    expect((await t.as('admin@example.com', 'GET', '/api/waitlist', undefined, { 'x-section': '2' })).json().entries).toEqual([])
    // What is stored cannot be read without the key.
    expect((await t.db.selectFrom('waitlist').select('contact').executeTakeFirstOrThrow()).contact!.toString('utf8')).not.toContain('pat@example.com')
  })
  it('turns an entry into a member, with the family tied to them', async () => {
    const { memberId } = (await t.as('admin@example.com', 'POST', `/api/waitlist/${id}/join`)).json()
    const m = (await t.as('admin@example.com', 'GET', `/api/members/${memberId}`)).json()
    expect(m).toMatchObject({ firstName: 'Robin', kind: 'youth', status: 'active', birthdate: '2015-04-02' })
    expect(m.privateDetails).toEqual([{ kind: 'phone', label: 'Pat R', value: '905-555-0100' }])
    expect(await t.db.selectFrom('member_viewer').select('email').where('member_id', '=', memberId).execute()).toEqual([{ email: 'pat@example.com' }])
    expect((await t.as('admin@example.com', 'GET', '/api/waitlist')).json().entries[0]).toMatchObject({ status: 'joined', memberId })
    expect((await t.as('admin@example.com', 'POST', `/api/waitlist/${id}/join`)).statusCode).toBe(404)
  })
})
describe('uniform sizes', () => {
  it('are kept on the member and counted for ordering', async () => {
    const all = (await t.as('admin@example.com', 'GET', '/api/members')).json() as { id: number; firstName: string }[]
    const robin = all.find((m) => m.firstName === 'Robin')!
    const m = (await t.as('admin@example.com', 'GET', `/api/members/${robin.id}`)).json()
    expect(m.uniformSize).toBe('')
    const { id: _i, familyEdit: _f, hasPhoto: _h, photoEdit: _p, seesNotes: _s, stays: _st, registration: _r, uniformSize: _u, ...input } = m
    expect((await t.as('admin@example.com', 'PUT', `/api/members/${robin.id}`, { ...input, uniformSize: 'Youth M' })).json().uniformSize).toBe('Youth M')
    // Saving without it leaves it.
    expect((await t.as('admin@example.com', 'PUT', `/api/members/${robin.id}`, input)).json().uniformSize).toBe('Youth M')
    const report = (await t.as('helper@example.com', 'GET', '/api/reports/uniforms')).json()
    expect(report.sizes).toEqual([{ size: 'Youth M', people: [{ memberId: robin.id, name: 'Robin R', kind: 'youth' }] }])
    expect((await t.as('parent@example.com', 'GET', '/api/reports/uniforms')).statusCode).toBe(403)
  })
})
