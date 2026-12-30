// Plan, Do, Review: the plan on an event, the troop's and the scouts' reviews, and the season report.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number, lee: number, camp: number, next: number
const ago = (days: number) => new Date(Date.now() - days * 86400000)
const day = (d: Date) => d.toISOString().slice(0, 10)
const input = (more: object = {}) => ({
  title: 'Winter camp', kind: 'Camp', startsAt: ago(5).toISOString(), endsAt: ago(3).toISOString(), allDay: false, location: '', status: 'scheduled',
  description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, signupsOpen: true, requirementIds: [], ...more,
})

beforeAll(async () => {
  t = await setup('review')
  await t.person('all@example.com', 'leader', ['basic', 'schedule'])
  await t.person('gc@example.com', 'commissioner')
  await t.person('mum@example.com', 'parent')
  await t.person('other@example.com', 'parent')
  ;[kim, lee] = (await t.db.insertInto('member').values([{ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }, { first_name: 'Lee', last_name: 'L', kind: 'youth', role: 'scout' }]).returning('id').execute()).map((r) => r.id) as [number, number]
  await t.db.insertInto('member_viewer').values([{ member_id: kim, email: 'mum@example.com' }, { member_id: lee, email: 'other@example.com' }]).execute()
})
afterAll(async () => t?.close())

describe('plan, do, review', () => {
  it('keeps the plan, and leaves it alone when a save does not send it', async () => {
    camp = (await t.as('all@example.com', 'POST', '/api/events', input({ areas: ['outdoors', 'leadership'], ledBy: 'youth', lead: 'Wolf patrol', aims: 'Sleep out in the snow' }))).json().id
    next = (await t.as('all@example.com', 'POST', '/api/events', input({ title: 'Food bank', kind: 'Community Service', startsAt: ago(-5).toISOString(), endsAt: null, areas: ['citizenship'], ledBy: 'scouter' }))).json().id
    expect((await t.as('all@example.com', 'POST', '/api/events', input({ areas: ['sports'] }))).statusCode).toBe(400)
    expect((await t.as('all@example.com', 'PUT', `/api/events/${camp}`, input())).statusCode).toBe(200)
    expect((await t.as('mum@example.com', 'GET', `/api/events/${camp}`)).json()).toMatchObject({ areas: ['outdoors', 'leadership'], ledBy: 'youth', lead: 'Wolf patrol', aims: 'Sleep out in the snow', review: null, reviews: null })
  })
  it('asks a youth who came how it went, and only them', async () => {
    await t.as('all@example.com', 'PUT', `/api/events/${camp}/attendance`, { memberIds: [kim] })
    expect((await t.as('mum@example.com', 'GET', '/api/home')).json().reviews).toMatchObject([{ eventId: camp, title: 'Winter camp', memberId: kim, firstName: 'Kim' }])
    expect((await t.as('other@example.com', 'GET', '/api/home')).json().reviews).toEqual([])
    const say = (email: string, member: number, event = camp) => t.as(email, 'PUT', `/api/events/${event}/reviews/${member}`, { rating: 4, wentWell: ' The quinzhee held up ', change: 'More hot chocolate' })
    expect((await say('other@example.com', lee)).statusCode).toBe(409)
    expect((await say('other@example.com', kim)).statusCode).toBe(404)
    expect((await say('mum@example.com', kim, next)).statusCode).toBe(409)
    expect((await say('mum@example.com', kim)).statusCode).toBe(204)
    expect((await t.as('mum@example.com', 'GET', '/api/home')).json().reviews).toEqual([])
    expect((await t.as('mum@example.com', 'GET', `/api/events/${camp}`)).json().myReviews).toEqual([{ memberId: kim, firstName: 'Kim', rating: 4, wentWell: 'The quinzhee held up', change: 'More hot chocolate' }])
  })
  it('lets a leader record the troop review, which the commissioner reads and a family does not', async () => {
    expect((await t.as('mum@example.com', 'PUT', `/api/events/${camp}/review`, { text: 'x' })).statusCode).toBe(403)
    expect((await t.as('all@example.com', 'PUT', `/api/events/${camp}/review`, { text: 'Fires took too long; practise first.' })).statusCode).toBe(204)
    const seen = (await t.as('gc@example.com', 'GET', `/api/events/${camp}`)).json()
    expect(seen.review.text).toBe('Fires took too long; practise first.')
    expect(seen.reviews).toEqual([{ memberId: kim, name: 'Kim K', rating: 4, wentWell: 'The quinzhee held up', change: 'More hot chocolate' }])
    expect((await t.as('mum@example.com', 'GET', `/api/events/${camp}`)).json()).toMatchObject({ review: null, reviews: null })
  })
  it('adds a season up', async () => {
    const url = `/api/reports/season?from=${day(ago(30))}&to=${day(ago(-30))}`
    expect((await t.as('mum@example.com', 'GET', url)).statusCode).toBe(403)
    const r = (await t.as('gc@example.com', 'GET', url)).json()
    expect(r).toMatchObject({
      events: 2, untagged: 0, led: { youth: 1, shared: 0, scouter: 1, unknown: 0 }, youth: 2, attendances: 1, nights: 2, reviewed: 1, rating: 4,
      byKind: [{ kind: 'Camp', n: 1 }, { kind: 'Community Service', n: 1 }],
    })
    expect(Object.fromEntries(r.byArea.map((a: { area: string; n: number }) => [a.area, a.n]))).toEqual({ outdoors: 1, leadership: 1, active: 0, citizenship: 1, creative: 0, beliefs: 0 })
    expect(r.list[0]).toMatchObject({ title: 'Winter camp', came: 1, nights: 2, aims: 'Sleep out in the snow', review: 'Fires took too long; practise first.', rating: 4, ratings: 1, quotes: [{ firstName: 'Kim', text: 'The quinzhee held up' }] })
  })
})

describe('a changed answer', () => {
  it('keeps the guests that were on it', async () => {
    await t.db.insertInto('event_signup').values({ event_id: next, member_id: kim, answer: 'maybe', guests: 2 }).execute()
    expect((await t.as('mum@example.com', 'PUT', `/api/events/${next}/answers/${kim}`, { answer: 'yes' })).statusCode).toBe(204)
    expect(await t.db.selectFrom('event_signup').select(['answer', 'guests']).where('event_id', '=', next).where('member_id', '=', kim).executeTakeFirst()).toEqual({ answer: 'yes', guests: 2 })
  })
})

describe('a leaders-only event', () => {
  it('is on the calendar for leaders and the commissioner, and does not exist for families', async () => {
    const id = (await t.as('all@example.com', 'POST', '/api/events', input({ title: 'Scouter planning night', kind: 'Planning', startsAt: ago(-8).toISOString(), endsAt: null, leadersOnly: true }))).json().id
    const titles = async (email: string) => (await t.as(email, 'GET', '/api/events')).json().map((e: { title: string }) => e.title)
    expect(await titles('all@example.com')).toContain('Scouter planning night')
    expect(await titles('gc@example.com')).toContain('Scouter planning night')
    expect(await titles('mum@example.com')).not.toContain('Scouter planning night')
    expect((await t.as('gc@example.com', 'GET', `/api/events/${id}`)).json().leadersOnly).toBe(true)
    for (const url of [`/api/events/${id}`, `/api/events/${id}/calendar.ics`, `/api/events/${id}/files`, `/api/events/${id}/consent`])
      expect((await t.as('mum@example.com', 'GET', url)).statusCode).toBe(404)
    expect((await t.as('mum@example.com', 'PUT', `/api/events/${id}/answers/${kim}`, { answer: 'yes' })).statusCode).toBe(404)
    expect((await t.as('mum@example.com', 'GET', '/api/home')).json().answers.map((a: { title: string }) => a.title)).not.toContain('Scouter planning night')
    // Opened to everyone again, it is there.
    await t.as('all@example.com', 'PUT', `/api/events/${id}`, input({ title: 'Scouter planning night', kind: 'Planning', startsAt: ago(-8).toISOString(), endsAt: null, leadersOnly: false }))
    expect(await titles('mum@example.com')).toContain('Scouter planning night')
  })
})

describe('guests', () => {
  it('come only to an event that takes them', async () => {
    const put = (guests: number) => t.as('mum@example.com', 'PUT', `/api/events/${next}/answers/${kim}`, { answer: 'yes', guests })
    await t.db.updateTable('event').set({ guests_allowed: false }).where('id', '=', next).execute()
    expect((await put(1)).statusCode).toBe(409)
    expect((await put(0)).statusCode).toBe(204)
    const e = (await t.as('all@example.com', 'GET', `/api/events/${next}`)).json()
    await t.as('all@example.com', 'PUT', `/api/events/${next}`, input({ title: e.title, kind: e.kind, startsAt: e.startsAt, endsAt: e.endsAt, guestsAllowed: true, costGuestCents: 1500 }))
    expect((await put(3)).statusCode).toBe(204)
    const mine = (await t.as('mum@example.com', 'GET', `/api/events/${next}`)).json()
    expect(mine).toMatchObject({ guestsAllowed: true, costGuestCents: 1500 })
    expect(mine.mine[0]).toMatchObject({ answer: 'yes', guests: 3 })
  })
})

describe('a date to remember', () => {
  it('is not answered, not attended, and not in the season report', async () => {
    const id = (await t.as('all@example.com', 'POST', '/api/events', input({ title: 'Forms due', kind: 'Deadline', startsAt: ago(-5).toISOString(), endsAt: null, noAttendance: true }))).json().id
    expect((await t.as('mum@example.com', 'GET', '/api/home')).json().answers.map((a: { title: string }) => a.title)).not.toContain('Forms due')
    expect((await t.as('mum@example.com', 'PUT', `/api/events/${id}/answers/${kim}`, { answer: 'yes' })).statusCode).toBe(409)
    expect((await t.as('all@example.com', 'GET', `/api/events/${id}`)).json().may).toMatchObject({ answer: false, attendance: false })
  })
})

describe('birthdays', () => {
  it('come from birth dates, for leaders', async () => {
    await t.db.updateTable('member').set({ birthdate: '2013-04-09' }).where('id', '=', kim).execute()
    expect((await t.as('mum@example.com', 'GET', '/api/birthdays')).statusCode).toBe(403)
    expect((await t.as('all@example.com', 'GET', '/api/birthdays')).json()).toContainEqual({ memberId: kim, name: 'Kim K', month: 4, day: 9, year: 2013 })
  })
})

describe('an event type', () => {
  it('comes from the list; an older event keeps the one it has', async () => {
    expect((await t.as('all@example.com', 'POST', '/api/events', input({ kind: 'Jamboree' }))).statusCode).toBe(400)
    const id = (await t.db.insertInto('event').values({ title: 'Old one', kind: 'Jamboree', starts_at: ago(-3) }).returning('id').executeTakeFirstOrThrow()).id
    const put = (kind: string) => t.as('all@example.com', 'PUT', `/api/events/${id}`, input({ title: 'Old one', kind, startsAt: ago(-3).toISOString(), endsAt: null }))
    expect((await put('Jamboree')).statusCode).toBe(200)
    expect((await put('Rally')).statusCode).toBe(400)
    expect((await put('Hike')).statusCode).toBe(200)
  })
})
