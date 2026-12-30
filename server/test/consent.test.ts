// Consent forms: families sign for their own youth; leaders see who signed,
// and only leaders with "private" see what is on a form.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let ana: number, ben: number, eventId: number

beforeAll(async () => {
  t = await setup('consent')
  await t.person('leader@example.com', 'leader', ['basic'])
  await t.person('medic@example.com', 'leader', ['basic', 'private'])
  // Every leader sees private details; a committee member given the roster alone does not.
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('parent@example.com', 'parent')
  const m = await t.db.insertInto('member').values([{ first_name: 'Ana', last_name: 'A', kind: 'youth', role: 'scout' }, { first_name: 'Ben', last_name: 'B', kind: 'youth', role: 'scout' }]).returning('id').execute()
  ;[ana, ben] = m.map((x) => x.id) as [number, number]
  await t.db.insertInto('member_viewer').values({ member_id: ana, email: 'parent@example.com' }).execute()
  await t.as('leader@example.com', 'GET', '/api/me')
  eventId = (await t.db.insertInto('event').values({ title: 'Canoe', starts_at: new Date('2026-06-12T22:00:00Z') }).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('event_signup').values([{ event_id: eventId, member_id: ana, answer: 'yes' }, { event_id: eventId, member_id: ben, answer: 'yes' }]).execute()
})
afterAll(async () => t?.close())

const sign = { agreed: ['attending', 'voluntary', 'verified'], signerName: 'Pat Parent', medical: 'Peanut allergy, carries an EpiPen', emergencyName: 'Sam', emergencyPhone: '555-0100', youthPhone: '', address: '1 Main St' }

describe('consent forms', () => {
  it('cannot be signed by the youth themself', async () => {
    const id = await t.person('ben@example.com', 'youth')
    await t.db.updateTable('person').set({ member_id: ben }).where('id', '=', id).execute()
    await t.db.insertInto('activity_form').values({ event_id: eventId, needs_consent: true, risk: null, leader_in_charge: null, submitted_at: null, submitted_by_person: null, decided_at: null, decided_by_person: null, st_form_id: null }).execute()
    expect((await t.as('ben@example.com', 'PUT', `/api/events/${eventId}/consent/${ben}`, sign)).statusCode).toBe(403)
    expect((await t.as('ben@example.com', 'GET', `/api/events/${eventId}/consent/${ben}`)).json().may.sign).toBe(false)
    await t.db.deleteFrom('activity_form').execute()
  })
  it('cannot be signed until the activity form asks for them', async () => {
    expect((await t.as('parent@example.com', 'PUT', `/api/events/${eventId}/consent/${ana}`, sign)).statusCode).toBe(409)
    await t.db.insertInto('activity_form').values({ event_id: eventId, needs_consent: true, risk: null, leader_in_charge: null, submitted_at: null, submitted_by_person: null, decided_at: null, decided_by_person: null, st_form_id: null }).execute()
    expect((await t.as('parent@example.com', 'GET', `/api/events/${eventId}/consent`)).json()).toMatchObject({ needed: true, people: [{ firstName: 'Ana', signed: null }] })
  })
  it('need every statement ticked, and only for the family\'s own youth', async () => {
    expect((await t.as('parent@example.com', 'PUT', `/api/events/${eventId}/consent/${ana}`, { ...sign, agreed: ['attending'] })).statusCode).toBe(400)
    expect((await t.as('parent@example.com', 'PUT', `/api/events/${eventId}/consent/${ben}`, sign)).statusCode).toBe(404)
    expect((await t.as('parent@example.com', 'PUT', `/api/events/${eventId}/consent/${ana}`, sign)).statusCode).toBe(204)
  })
  it('show leaders who signed, and the details only with "private", sealed at rest', async () => {
    const list = (await t.as('roster@example.com', 'GET', `/api/events/${eventId}/consent`)).json()
    expect(list.people.map((p: { firstName: string; signed: { by: string } | null }) => [p.firstName, p.signed?.by ?? null])).toEqual([['Ana', 'Pat Parent'], ['Ben', null]])
    expect((await t.as('roster@example.com', 'GET', `/api/events/${eventId}/consent/${ana}`)).statusCode).toBe(404)
    const view = (await t.as('leader@example.com', 'GET', `/api/events/${eventId}/consent/${ana}`)).json()
    expect([view.details.medical, view.may.sign]).toEqual(['Peanut allergy, carries an EpiPen', false])
    const raw = await t.db.selectFrom('consent_form').select('details').executeTakeFirstOrThrow()
    expect(raw.details.toString('latin1')).not.toContain('Peanut')
    const audited = await t.db.selectFrom('audit').select('action').where('action', '=', 'consent form viewed').execute()
    expect(audited.length).toBe(1)
  })
})
