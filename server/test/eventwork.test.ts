// An event's badge work and what it counts: the home card, the badge page, nights and hours for those who came.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { importCatalogue } from '../src/import/catalogue.js'
import { setup } from './helpers.js'
import { syncEventCounts } from '../src/counters.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number, lee: number, grown: number, eventId: number
const soon = (days: number) => new Date(Date.now() + days * 86400000)
const input = (more: object = {}) => ({
  title: 'Winter camp', kind: 'Camp', startsAt: soon(10).toISOString(), endsAt: soon(12).toISOString(), allDay: false, location: '', status: 'scheduled',
  description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, signupsOpen: true, requirementIds: ['campingskills2.1', 'campingskills2.2'], ...more,
})
const entries = (memberId: number) => t.db.selectFrom('tally_entry').select(['requirement_id', 'amount', 'auto']).where('member_id', '=', memberId).orderBy('requirement_id').execute()

beforeAll(async () => {
  t = await setup('eventwork')
  await importCatalogue(t.db, {
    MetaData: [
      { badgeid: 'campingskills2', name: 'Camping Skills 2', type: 'Staged', programs: '1', requirements: '1&2&13' },
      { badgeid: 'chiefscoutsawardcp', name: "Chief Scout's Award", type: 'Award', programs: '1', requirements: 'C3' },
    ],
    Requirements: [
      { badgeid: 'campingskills2', requirementid: 'campingskills2.1', requirement: '1', description: 'Pack a bag', weight: 100 },
      { badgeid: 'campingskills2', requirementid: 'campingskills2.2', requirement: '2', description: 'Pitch a tent', weight: 100 },
      { badgeid: 'campingskills2', requirementid: 'campingskills2.13', requirement: '13', description: 'Two nights', weight: 100, autocompletion: 'tally:campingskills2.13-2' },
      { badgeid: 'chiefscoutsawardcp', requirementid: 'chiefscoutsawardcp.C3', requirement: 'C3', description: '30 hours', weight: 100, autocompletion: 'tally:chiefscoutsawardcp.C3-30' },
    ],
  })
  await t.person('all@example.com', 'leader', ['basic', 'badges', 'schedule'])
  await t.person('mum@example.com', 'parent')
  ;[kim, lee, grown] = (await t.db.insertInto('member').values([
    { first_name: 'Kim', kind: 'youth', role: 'scout' }, { first_name: 'Lee', kind: 'youth', role: 'scout' }, { first_name: 'Pat', kind: 'leader', role: 'scouter' },
  ]).returning('id').execute()).map((r) => r.id) as [number, number, number]
  await t.db.insertInto('member_viewer').values([{ member_id: kim, email: 'mum@example.com' }, { member_id: lee, email: 'mum@example.com' }]).execute()
  await t.db.insertInto('requirement_mark').values({ member_id: kim, requirement_id: 'campingskills2.1', state: 'done', at: new Date(), recorded_by: 'A Leader' }).execute()
})
afterAll(async () => t?.close())

describe('an event with badge work', () => {
  it('keeps its numbers', async () => {
    const made = await t.as('all@example.com', 'POST', '/api/events', input({ nights: 2, hikes: 1, serviceHours: 3.5 }))
    expect(made.statusCode).toBe(201)
    eventId = made.json().id
    expect((await t.as('mum@example.com', 'GET', `/api/events/${eventId}`)).json()).toMatchObject({ nights: 2, hikes: 1, serviceHours: 3.5 })
    expect((await t.as('all@example.com', 'POST', '/api/events', input({ nights: 61 }))).statusCode).toBe(400)
  })
  it('says on the home card what it counts toward and what each youth still needs', async () => {
    const card = (await t.as('mum@example.com', 'GET', '/api/home')).json().answers[0]
    expect(card.badges).toEqual(['Camping Skills 2'])
    expect(card.youth).toEqual([{ memberId: kim, firstName: 'Kim', costCents: 0, need: 1 }, { memberId: lee, firstName: 'Lee', costCents: 0, need: 2 }])
  })
  it('shows on the badge page which of the rest can be done there', async () => {
    const b = (await t.as('mum@example.com', 'GET', `/api/members/${kim}/badges/campingskills2`)).json()
    const coming = Object.fromEntries(b.requirements.map((r: { code: string; coming: { title: string }[] }) => [r.code, r.coming.map((e) => e.title)]))
    expect(coming).toEqual({ 1: [], 2: ['Winter camp'], 13: [] })
  })
  it('adds its nights and hours for the youth who came, once', async () => {
    const take = (memberIds: number[]) => t.as('all@example.com', 'PUT', `/api/events/${eventId}/attendance`, { memberIds })
    expect((await take([kim, lee, grown])).statusCode).toBe(204)
    expect((await take([kim, grown])).statusCode).toBe(204)
    expect(await entries(kim)).toEqual([{ requirement_id: 'campingskills2.13', amount: '2.00', auto: true }, { requirement_id: 'chiefscoutsawardcp.C3', amount: '3.50', auto: true }])
    expect([await entries(lee), await entries(grown)]).toEqual([[], []])
    expect((await t.as('mum@example.com', 'GET', `/api/members/${kim}/progress`)).json()).toMatchObject({ nights: 2, hikes: 0, serviceHours: 3.5 })
    // The two nights complete the requirement that asks for two.
    const b = (await t.as('mum@example.com', 'GET', `/api/members/${kim}/badges/campingskills2`)).json()
    expect(b.requirements.find((r: { code: string }) => r.code === '13')).toMatchObject({ done: true, how: 'rule' })
  })
  it('follows a change to the numbers, leaves hand-made entries alone, and takes them back when cancelled', async () => {
    await t.db.insertInto('tally_entry').values({ member_id: kim, requirement_id: 'campingskills2.13', kind: 'add', amount: 1, at: new Date(), event_id: eventId }).execute()
    expect((await t.as('all@example.com', 'PUT', `/api/events/${eventId}`, input({ nights: 3 }))).statusCode).toBe(200)
    expect(await entries(kim)).toEqual([{ requirement_id: 'campingskills2.13', amount: '1.00', auto: false }, { requirement_id: 'campingskills2.13', amount: '3.00', auto: true }])
    expect((await t.as('all@example.com', 'PUT', `/api/events/${eventId}`, input({ nights: 3, status: 'cancelled' }))).statusCode).toBe(200)
    expect(await entries(kim)).toEqual([{ requirement_id: 'campingskills2.13', amount: '1.00', auto: false }])
  })
  it('counts each youth once however many people save the roll at the same moment', async () => {
    const e = await t.db.insertInto('event').values({ title: 'Night hike', kind: 'Hike', starts_at: soon(-1), nights: 1, hikes: 0, service_hours: 2 }).returning('id').executeTakeFirstOrThrow()
    await t.db.insertInto('event_attendance').values([kim, lee].map((member_id) => ({ event_id: e.id, member_id, source: 'tracker' as const }))).execute()
    await syncEventCounts(t.db, e.id)
    const count = async () => Number((await t.db.selectFrom('tally_entry').select((eb) => eb.fn.countAll<string>().as('n')).where('event_id', '=', e.id).executeTakeFirstOrThrow()).n)
    const once = await count()
    expect(once).toBeGreaterThan(0)
    for (let round = 0; round < 5; round++) {
      await Promise.all(Array.from({ length: 8 }, () => syncEventCounts(t.db, e.id)))
      await Promise.all(Array.from({ length: 8 }, () => t.db.transaction().execute((tx) => syncEventCounts(tx, e.id))))
    }
    expect(await count()).toBe(once)
  })
})
