// Events suggested by scouts: seen by the scout and leaders, decided by a leader who runs the calendar.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const soon = (days: number, hour = 14) => new Date(Date.UTC(2031, 5, 1 + days, hour)).toISOString()
const idea = (over: Record<string, unknown> = {}) => ({
  title: 'Canoe day', kind: 'Other Activity', startsAt: soon(0), endsAt: soon(0, 20), location: 'Otter River', why: 'We want to try paddling before the summer trip.',
  costYouthCents: 1500, bring: 'Water bottle\nHat\n', leads: 'Kim: safety talk', timetable: [{ day: 0, starts: '10:00', title: 'Paddle strokes' }], areas: ['outdoors'], requirementIds: ['b1.1', 'none.1'], ...over,
})

beforeAll(async () => {
  t = await setup('proposals')
  await t.person('lead@example.com', 'leader', ['basic', 'schedule'])
  await t.person('helper@example.com', 'leader', ['basic'])
  // Every leader decides on a suggestion; a committee member given the roster alone neither sees nor decides.
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('kim@example.com', 'youth')
  await t.person('sam@example.com', 'youth')
  await t.person('mum@example.com', 'parent')
  await t.db.insertInto('badge').values({ id: 'b1', name: 'Paddling', short_name: 'Paddling', type: 'badge' }).execute()
  await t.db.insertInto('requirement').values({ id: 'b1.1', badge_id: 'b1', code: '1', text: 'Paddle', position: 1 }).execute()
})
afterAll(async () => t?.close())
const home = async (who: string) => (await t.as(who, 'GET', '/api/home')).json().proposals

describe('an event suggested by a scout', () => {
  let id = 0
  it('is taken from a scout only, with a day still to come', async () => {
    expect((await t.as('mum@example.com', 'POST', '/api/proposals', idea())).statusCode).toBe(403)
    expect((await t.as('lead@example.com', 'POST', '/api/proposals', idea())).statusCode).toBe(403)
    expect((await t.as('kim@example.com', 'POST', '/api/proposals', idea({ startsAt: '2020-01-01T10:00:00Z', endsAt: null }))).statusCode).toBe(400)
    expect((await t.as('kim@example.com', 'POST', '/api/proposals', idea({ endsAt: soon(-1) }))).statusCode).toBe(400)
    const made = await t.as('kim@example.com', 'POST', '/api/proposals', idea())
    expect(made.statusCode).toBe(201)
    id = made.json().id
  })

  it('is seen by its scout and leaders, and by nobody else', async () => {
    expect((await t.as('sam@example.com', 'GET', `/api/proposals/${id}`)).statusCode).toBe(404)
    expect((await t.as('mum@example.com', 'GET', `/api/proposals/${id}`)).statusCode).toBe(404)
    expect((await t.as('sam@example.com', 'GET', '/api/proposals')).json()).toEqual([])
    expect((await t.as('kim@example.com', 'GET', `/api/proposals/${id}`)).json()).toMatchObject({ status: 'waiting', mine: true, may: { change: true, decide: false }, requirements: [{ id: 'b1.1', badgeName: 'Paddling' }] })
    expect((await t.as('helper@example.com', 'GET', `/api/proposals/${id}`)).json().may).toEqual({ change: false, decide: true })
    expect((await t.as('roster@example.com', 'GET', `/api/proposals/${id}`)).statusCode).toBe(404)
    expect((await t.as('lead@example.com', 'GET', `/api/proposals/${id}`)).json().may).toEqual({ change: false, decide: true })
    // It is not on the calendar.
    expect((await t.as('kim@example.com', 'GET', '/api/events')).json()).toEqual([])
    expect(await home('lead@example.com')).toMatchObject([{ id, title: 'Canoe day', by: 'kim', toDecide: true }])
    expect(await home('helper@example.com')).toMatchObject([{ id, title: 'Canoe day', by: 'kim', toDecide: true }])
    expect(await home('roster@example.com')).toEqual([])
    expect(await home('kim@example.com')).toMatchObject([{ id, status: 'waiting', toDecide: false }])
    expect(await home('mum@example.com')).toEqual([])
  })

  it('can be sent back with a note, changed, and then waits again', async () => {
    expect((await t.as('roster@example.com', 'POST', `/api/proposals/${id}/decision`, { decision: 'return', note: 'x' })).statusCode).toBe(403)
    expect((await t.as('lead@example.com', 'POST', `/api/proposals/${id}/decision`, { decision: 'return', note: ' ' })).statusCode).toBe(400)
    expect((await t.as('lead@example.com', 'POST', `/api/proposals/${id}/decision`, { decision: 'return', note: 'Who has the canoes?' })).statusCode).toBe(200)
    expect(await home('lead@example.com')).toEqual([])
    expect(await home('kim@example.com')).toMatchObject([{ status: 'returned', note: 'Who has the canoes?' }])
    expect((await t.as('lead@example.com', 'POST', `/api/proposals/${id}/decision`, { decision: 'approve', note: '' })).statusCode).toBe(409)
    expect((await t.as('sam@example.com', 'PUT', `/api/proposals/${id}`, idea())).statusCode).toBe(404)
    expect((await t.as('kim@example.com', 'PUT', `/api/proposals/${id}`, idea({ leads: 'Kim: safety talk\nCanoes from the Rovers' }))).statusCode).toBe(200)
    expect((await t.as('kim@example.com', 'GET', `/api/proposals/${id}`)).json()).toMatchObject({ status: 'waiting', leads: 'Kim: safety talk\nCanoes from the Rovers' })
  })

  it('becomes an event when approved: youth-led, with its timetable and kit list, sign-up not yet open', async () => {
    const done = (await t.as('lead@example.com', 'POST', `/api/proposals/${id}/decision`, { decision: 'approve', note: 'Great plan.' })).json()
    expect(done.eventId).toBeGreaterThan(0)
    const e = (await t.as('mum@example.com', 'GET', `/api/events/${done.eventId}`)).json()
    expect(e).toMatchObject({ title: 'Canoe day', kind: 'Other Activity', location: 'Otter River', costYouthCents: 1500, ledBy: 'youth', lead: 'kim', areas: ['outdoors'], signupsOpen: false, campBlocks: 1 })
    expect(e.requirements).toMatchObject([{ id: 'b1.1' }])
    const plan = (await t.as('mum@example.com', 'GET', `/api/events/${done.eventId}/camp`)).json()
    expect(plan.blocks).toMatchObject([{ title: 'Paddle strokes', starts: '10:00', status: 'agreed' }])
    expect(plan.gearPersonal).toEqual(['Water bottle', 'Hat'])
    expect(await home('kim@example.com')).toMatchObject([{ status: 'approved', eventId: done.eventId, note: 'Great plan.' }])
    // Approved, it is no longer the scout's to change or withdraw.
    expect((await t.as('kim@example.com', 'PUT', `/api/proposals/${id}`, idea())).statusCode).toBe(403)
    expect((await t.as('kim@example.com', 'DELETE', `/api/proposals/${id}`)).statusCode).toBe(403)
  })

  it('can be declined with a reason, or withdrawn by its scout', async () => {
    const a = (await t.as('sam@example.com', 'POST', '/api/proposals', idea({ title: 'Movie night' }))).json().id
    const b = (await t.as('sam@example.com', 'POST', '/api/proposals', idea({ title: 'Laser tag' }))).json().id
    expect((await t.as('lead@example.com', 'POST', `/api/proposals/${a}/decision`, { decision: 'decline', note: 'Not this term.' })).statusCode).toBe(200)
    expect((await t.as('sam@example.com', 'GET', `/api/proposals/${a}`)).json()).toMatchObject({ status: 'declined', note: 'Not this term.', decidedBy: 'lead', may: { change: false } })
    expect((await t.as('kim@example.com', 'DELETE', `/api/proposals/${b}`)).statusCode).toBe(404)
    expect((await t.as('sam@example.com', 'DELETE', `/api/proposals/${b}`)).statusCode).toBe(204)
    expect((await t.as('lead@example.com', 'GET', '/api/proposals')).json().map((p: { title: string }) => p.title).sort()).toEqual(['Canoe day', 'Movie night'])
  })
})
