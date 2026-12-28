// The guards go by the route a request matched, so writing the same address another way gets nowhere new.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let scout = 0, meeting = 0
const youth = { firstName: 'Scout', lastName: 'Tester', kind: 'youth', role: 'scout', patrolId: null, status: 'active', birthdate: '2015-05-01', joinedOn: '2024-09-10', leftOn: null, scoutingSince: null, membershipNumber: null, photoConsent: true, emails: [] }

beforeAll(async () => {
  t = await setup('addresses')
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'schedule', 'private', 'money'])
  const akela = await t.person('akela@example.com', 'leader', ['basic', 'private', 'money', 'schedule', 'badges'])
  await t.person('family@example.com', 'parent')
  scout = (await t.as('admin@example.com', 'POST', '/api/members', youth)).json().id
  const leader = await t.as('admin@example.com', 'POST', '/api/members', { ...youth, firstName: 'Akela', kind: 'leader', role: 'scouter' }, { 'x-section': '2' })
  await t.db.updateTable('person').set({ member_id: leader.json().id }).where('id', '=', akela).execute()
  await t.db.insertInto('member_viewer').values({ member_id: scout, email: 'family@example.com' }).execute()
  meeting = (await t.db.insertInto('event').values({ title: 'Scouter meeting', starts_at: new Date(Date.now() + 864e5), leaders_only: true, section_id: 3, sections: [3] } as never).returning('id').executeTakeFirstOrThrow()).id
})
afterAll(async () => t?.close())

const spellings = (id: number) => [`${id}`, `${id}.0`, [...String(id)].map((d) => `%3${d}`).join(''), `0${id}`, `${id}e0`]

describe('an address written another way', () => {
  it('does not show a Scouter another section’s member', async () => {
    for (const s of spellings(scout)) {
      const res = await t.as('akela@example.com', 'GET', `/api/members/${s}`)
      expect([400, 404], s).toContain(res.statusCode)
    }
    expect((await t.as('admin@example.com', 'GET', `/api/members/${scout}`)).statusCode).toBe(200)
  })
  it('does not show a family a leaders-only event, or its calendar file', async () => {
    for (const s of spellings(meeting)) {
      expect([400, 404], s).toContain((await t.as('family@example.com', 'GET', `/api/events/${s}`)).statusCode)
      expect([400, 404], s).toContain((await t.as('family@example.com', 'GET', `/api/events/${s}/calendar.ics`)).statusCode)
    }
  })
  it('does not get past the sign-in', async () => {
    for (const url of ['/%61pi/me', `/%61pi/events/${meeting}/calendar.ics`, '/%61pi/badges', `/api/events/%3${meeting}`]) {
      const res = await t.app.inject({ method: 'GET', url })
      expect(res.statusCode, url).toBe(401)
    }
    // A change from another site is still refused when the address is written another way.
    const res = await t.app.inject({ method: 'POST', url: '/%61pi/members', headers: { 'cf-access-jwt-assertion': await t.sign({ email: 'admin@example.com' }), origin: 'https://elsewhere.example' }, payload: youth })
    expect(res.statusCode).toBe(403)
  })

})

describe('a member’s number inside a request', () => {
  it('is checked against the sections of whoever asks', async () => {
    const paid = await t.as('admin@example.com', 'POST', '/api/payments', { memberId: scout, eventId: null, cents: 500, method: 'cash', deposit: false, onDay: '2026-12-01', notes: '' })
    expect(paid.statusCode).toBe(201)
    // A Cub Scouter with the money permission does not remove a Scout's payment, or set a Scout's price.
    expect((await t.as('akela@example.com', 'DELETE', `/api/payments/${paid.json().id}`, undefined, { 'x-section': '2' })).statusCode).toBe(404)
    const pack = (await t.db.insertInto('event').values({ title: 'Pack night', starts_at: new Date(Date.now() - 864e5), section_id: 2, sections: [2] } as never).returning('id').executeTakeFirstOrThrow()).id
    expect((await t.as('akela@example.com', 'PUT', `/api/events/${pack}/prices/${scout}`, { cents: 0 }, { 'x-section': '2' })).statusCode).toBe(404)
    // Nor tick a Scout as having come to a Cub night, or answer for one.
    expect((await t.as('akela@example.com', 'PUT', `/api/events/${pack}/attendance`, { memberIds: [scout] }, { 'x-section': '2' })).statusCode).toBe(204)
    expect(await t.db.selectFrom('event_attendance').select('member_id').where('event_id', '=', pack).execute()).toEqual([])
    expect((await t.as('akela@example.com', 'PUT', `/api/events/${pack}/answers/${scout}`, { answer: 'yes' }, { 'x-section': '2' })).statusCode).toBe(404)
    // The Scout's own section still can.
    expect((await t.as('admin@example.com', 'DELETE', `/api/payments/${paid.json().id}`)).statusCode).toBe(204)
  })
})
