// Sharing a fundraiser into wallets, a youth's record, the section's top award, and the Group's papers and gear.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let a = 0, b = 0, cub = 0
const bytes = { 'content-type': 'application/octet-stream' }
const youth = (first: string) => ({
  firstName: first, lastName: 'Tester', kind: 'youth', role: 'scout', patrolId: null, status: 'active',
  birthdate: '2014-05-01', joinedOn: '2025-09-10', leftOn: null, scoutingSince: null, membershipNumber: '123', photoConsent: true, emails: [],
})

beforeAll(async () => {
  t = await setup('additions')
  await t.person('lead@example.com', 'leader', ['administer', 'basic', 'schedule', 'money', 'badges'])
  await t.person('helper@example.com', 'leader', ['basic'])
  // Every leader handles money; a committee member given the roster alone does not.
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('committee@example.com', 'committee')
  await t.person('parent@example.com', 'parent')
  a = (await t.as('lead@example.com', 'POST', '/api/members', youth('Ash'))).json().id
  b = (await t.as('lead@example.com', 'POST', '/api/members', youth('Birch'))).json().id
  cub = (await t.as('lead@example.com', 'POST', '/api/members', youth('Cedar'), { 'x-section': '2' })).json().id
  await t.db.insertInto('member_viewer').values({ member_id: a, email: 'parent@example.com' }).execute()
})
afterAll(async () => t?.close())

describe('a fundraiser', () => {
  it('is shared into wallets as credits, and undone in one step', async () => {
    const shared = await t.as('lead@example.com', 'POST', '/api/fundraisers', { name: 'Apple Day', onDay: '2026-10-17', shares: [{ memberId: a, cents: 3334 }, { memberId: b, cents: 3333 }] })
    expect(shared.statusCode).toBe(201)
    expect(shared.json()[0]).toMatchObject({ name: 'Apple Day', totalCents: 6667 })
    const wallet = (await t.as('parent@example.com', 'GET', `/api/members/${a}/fees`)).json()
    expect(JSON.stringify(wallet)).toContain('Fundraiser: Apple Day')
    expect((await t.as('lead@example.com', 'GET', '/api/fees')).json().find((x: { memberId: number }) => x.memberId === a)).toMatchObject({ paidCents: 3334 })
    expect((await t.as('lead@example.com', 'DELETE', `/api/fundraisers/${shared.json()[0].id}`)).json()).toEqual([])
    expect(await t.db.selectFrom('payment').select('id').execute()).toEqual([])
  })
  it('is for those who handle money, and only for members of the section', async () => {
    expect((await t.as('roster@example.com', 'POST', '/api/fundraisers', { name: 'x', onDay: '2026-10-17', shares: [{ memberId: a, cents: 100 }] })).statusCode).toBe(403)
    expect((await t.as('lead@example.com', 'POST', '/api/fundraisers', { name: 'x', onDay: '2026-10-17', shares: [{ memberId: cub, cents: 100 }] })).statusCode).toBe(400)
    expect((await t.as('lead@example.com', 'POST', '/api/fundraisers', { name: 'x', onDay: '2026-10-17', shares: [{ memberId: a, cents: 100 }, { memberId: a, cents: 100 }] })).statusCode).toBe(400)
  })
})

describe("a youth's record", () => {
  it('lists what they came to in a year, and their sections for the whole record', async () => {
    const event = { title: 'Fall camp', kind: 'Camp', startsAt: '2026-10-02T22:00:00.000Z', endsAt: '2026-10-04T16:00:00.000Z', allDay: false, location: 'Woods', status: 'scheduled', description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, costGuestCents: 0, signupsOpen: true, requirementIds: [] }
    const camp = (await t.as('lead@example.com', 'POST', '/api/events', event)).json().id
    await t.db.updateTable('event').set({ nights: 2 }).where('id', '=', camp).execute()
    await t.db.insertInto('event_attendance').values({ event_id: camp, member_id: a }).execute()
    const year = (await t.as('parent@example.com', 'GET', `/api/members/${a}/record?from=2026-09-01&to=2027-08-31`)).json()
    expect(year.member).toMatchObject({ name: 'Ash Tester', membershipNumber: '123' })
    expect(year.events.map((e: { title: string }) => e.title)).toEqual(['Fall camp'])
    expect(year.counts).toMatchObject({ events: 1, nights: 2 })
    expect((await t.as('parent@example.com', 'GET', `/api/members/${a}/record?from=2025-09-01&to=2026-08-31`)).json().events).toEqual([])
    const whole = (await t.as('lead@example.com', 'GET', `/api/members/${a}/record`)).json()
    expect(whole.stays.map((s: { section: string }) => s.section)).toEqual(['Scouts'])
    expect(whole.events).toHaveLength(1)
    // Another family does not get it.
    expect((await t.as('parent@example.com', 'GET', `/api/members/${b}/record`)).statusCode).toBe(404)
  })
  it("shows the section's top award with its steps", async () => {
    await t.db.insertInto('badge').values({ id: 'chiefscoutsawardcp', name: "Chief Scout's Award", short_name: 'CSA', type: 'Award', category: 'Other', logic: 'A1&B2', sections: [3] } as never).execute()
    await t.db.insertInto('requirement').values([
      { id: 'chiefscoutsawardcp.A1', badge_id: 'chiefscoutsawardcp', code: 'A1', position: 1, text: 'Review', counts: true },
      { id: 'chiefscoutsawardcp.B2', badge_id: 'chiefscoutsawardcp', code: 'B2', position: 2, text: 'Stages', counts: true, auto_logic: 'stagescount:18' },
    ] as never).execute()
    const top = (await t.as('parent@example.com', 'GET', `/api/members/${a}/progress`)).json().top
    expect(top).toMatchObject({ name: "Chief Scout's Award", complete: false })
    expect(top.steps).toEqual([{ code: 'A1', label: 'Review your progress', done: false }, { code: 'B2', label: 'Outdoor Adventure Skills stages', done: false, have: 0, need: 18 }])
  })
})

describe('records and gear', () => {
  const pdf = Buffer.from('%PDF-1.4 minutes')
  const filed = (who: string, audience: string, title: string, headers = {}) =>
    t.as(who, 'POST', `/api/records?name=m.pdf&title=${encodeURIComponent(title)}&kind=minutes&onDay=2026-11-03&audience=${audience}`, pdf, { ...bytes, ...headers })
  it('are filed by those who administer or the Committee, read by Scouters, with some for the Committee only', async () => {
    expect((await filed('helper@example.com', 'leaders', 'No')).statusCode).toBe(403)
    expect((await filed('lead@example.com', 'leaders', 'November minutes')).statusCode).toBe(201)
    const closed = await filed('committee@example.com', 'committee', 'In camera')
    expect(closed.statusCode).toBe(201)
    const secret = closed.json().documents.find((d: { title: string }) => d.title === 'In camera').id
    const seen = (await t.as('helper@example.com', 'GET', '/api/records')).json()
    expect(seen.documents.map((d: { title: string }) => d.title)).toEqual(['November minutes'])
    expect(seen.may).toMatchObject({ file: false, committee: false, gear: true })
    expect((await t.as('helper@example.com', 'GET', `/api/records/${secret}/file`)).statusCode).toBe(404)
    const got = await t.as('committee@example.com', 'GET', `/api/records/${secret}/file`)
    expect(got.statusCode).toBe(200)
    expect(got.headers['content-disposition']).toContain('attachment')
    expect((await t.as('parent@example.com', 'GET', '/api/records')).statusCode).toBe(403)
    // Each section has its own.
    expect((await t.as('lead@example.com', 'GET', '/api/records', undefined, { 'x-section': '2' })).json().documents).toEqual([])
    expect((await t.as('lead@example.com', 'DELETE', `/api/records/${secret}`)).json().documents).toHaveLength(1)
  })
  it('keep a gear list per section', async () => {
    const tent = { name: 'Tent', quantity: 4, condition: 'good', location: 'Shed', notes: '' }
    // Any Scouter who sees the roster keeps the list; a parent does not.
    expect((await t.as('parent@example.com', 'POST', '/api/equipment', tent)).statusCode).toBe(403)
    const first = (await t.as('helper@example.com', 'POST', '/api/equipment', tent)).json().equipment
    expect((await t.as('helper@example.com', 'DELETE', `/api/equipment/${first[0].id}`)).json().equipment).toEqual([])
    const added = (await t.as('lead@example.com', 'POST', '/api/equipment', tent)).json().equipment
    expect(added).toHaveLength(1)
    expect((await t.as('lead@example.com', 'PUT', `/api/equipment/${added[0].id}`, { ...tent, quantity: 3, condition: 'repair' })).json().equipment[0]).toMatchObject({ quantity: 3, condition: 'repair' })
    expect((await t.as('lead@example.com', 'GET', '/api/records', undefined, { 'x-section': '2' })).json().equipment).toEqual([])
    expect((await t.as('lead@example.com', 'DELETE', `/api/equipment/${added[0].id}`)).json().equipment).toEqual([])
  })
})
