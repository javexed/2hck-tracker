// The calendar: who sees answers, attendance and leader notes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let eventId: number
let mine: number

beforeAll(async () => {
  t = await setup('events')
  await t.person('leader@example.com', 'leader', ['basic'])
  await t.person('scheduler@example.com', 'leader', ['basic', 'schedule'])
  // Every leader runs the calendar and signs off badges; a committee member given the roster alone does neither.
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('parent@example.com', 'parent')
  const [a, b] = await t.db.insertInto('member').values([{ first_name: 'Ana', last_name: 'X', kind: 'youth', role: 'scout' }, { first_name: 'Ben', last_name: 'Y', kind: 'youth', role: 'scout' }]).returning('id').execute()
  mine = a!.id
  await t.db.insertInto('member_viewer').values({ member_id: mine, email: 'parent@example.com' }).execute()
  eventId = (await t.db.insertInto('event').values({
    title: 'Winter camp', kind: 'Camp', starts_at: new Date('2026-01-16T23:00:00Z'), ends_at: new Date('2026-01-18T19:00:00Z'),
    description: 'Bring a **warm** bag', leader_notes: 'Medical forms in the blue binder', cost_youth_cents: 8000,
  }).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('event_signup').values([{ event_id: eventId, member_id: mine, answer: 'yes' }, { event_id: eventId, member_id: b!.id, answer: 'no' }]).execute()
  await t.db.insertInto('event_attendance').values({ event_id: eventId, member_id: mine }).execute()
})
afterAll(async () => t?.close())

describe('events', () => {
  it('give leaders counts, everyone\'s answers, and leader notes', async () => {
    const list = (await t.as('leader@example.com', 'GET', '/api/events')).json()
    expect(list[0]).toMatchObject({ title: 'Winter camp', counts: { yes: 1, attended: 1 }, mine: [] })
    const e = (await t.as('leader@example.com', 'GET', `/api/events/${eventId}`)).json()
    expect(e.leaderNotes).toBe('Medical forms in the blue binder')
    expect(e.people.map((p: { firstName: string; answer: string; attended: boolean }) => [p.firstName, p.answer, p.attended])).toEqual([['Ana', 'yes', true], ['Ben', 'no', false]])
  })
  it('give a family only its own youth, without leader notes or anyone else', async () => {
    const list = (await t.as('parent@example.com', 'GET', '/api/events')).json()
    expect(list[0]).toMatchObject({ counts: null, mine: [{ memberId: mine, firstName: 'Ana', answer: 'yes', attended: true }] })
    const e = (await t.as('parent@example.com', 'GET', `/api/events/${eventId}`)).json()
    expect([e.people, e.leaderNotes, e.description, e.costYouthCents]).toEqual([null, null, 'Bring a **warm** bag', 8000])
  })
  it('filter by date', async () => {
    expect((await t.as('leader@example.com', 'GET', '/api/events?from=2026-02-01')).json()).toEqual([])
    expect((await t.as('leader@example.com', 'GET', '/api/events?from=2026-01-01&to=2026-02-01')).json().length).toBe(1)
  })
})

describe('changing events', () => {
  const input = {
    title: 'Spring hike', kind: 'Hike', startsAt: '2026-04-11T13:00:00.000Z', endsAt: '2026-04-11T19:00:00.000Z', allDay: false, location: 'Ridge Trail',
    status: 'scheduled', description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, signupsOpen: true, requirementIds: [],
  }
  let hike: number
  it('lets a leader with "schedule" add, change and remove events', async () => {
    expect((await t.as('roster@example.com', 'POST', '/api/events', input)).statusCode).toBe(403)
    expect((await t.as('scheduler@example.com', 'POST', '/api/events', { ...input, endsAt: '2026-04-10T19:00:00.000Z' })).statusCode).toBe(400)
    const res = await t.as('scheduler@example.com', 'POST', '/api/events', input)
    expect(res.statusCode).toBe(201)
    hike = res.json().id
    expect((await t.as('scheduler@example.com', 'PUT', `/api/events/${hike}`, { ...input, title: 'Spring hike (longer)' })).statusCode).toBe(200)
    expect((await t.as('parent@example.com', 'GET', `/api/events/${hike}`)).json()).toMatchObject({ title: 'Spring hike (longer)', may: { edit: false, attendance: false, answer: true } })
    // How risky it is: said by the Scouter, kept when a later change does not mention it.
    expect((await t.as('scheduler@example.com', 'GET', `/api/events/${hike}`)).json().riskTier).toBe('')
    expect((await t.as('scheduler@example.com', 'PUT', `/api/events/${hike}`, { ...input, title: 'Spring hike (longer)', riskTier: 'purple' })).statusCode).toBe(400)
    expect((await t.as('scheduler@example.com', 'PUT', `/api/events/${hike}`, { ...input, title: 'Spring hike (longer)', riskTier: 'yellow' })).statusCode).toBe(200)
    expect((await t.as('scheduler@example.com', 'PUT', `/api/events/${hike}`, { ...input, title: 'Spring hike (longer)' })).statusCode).toBe(200)
    expect((await t.as('scheduler@example.com', 'GET', `/api/events/${hike}`)).json().riskTier).toBe('yellow')
  })
  it('lets a family answer for its own youth while sign-ups are open, not for others', async () => {
    expect((await t.as('parent@example.com', 'PUT', `/api/events/${hike}/answers/${mine}`, { answer: 'maybe' })).statusCode).toBe(204)
    expect((await t.as('parent@example.com', 'GET', `/api/events/${hike}`)).json().mine[0].answer).toBe('maybe')
    const ben = (await t.db.selectFrom('member').select('id').where('first_name', '=', 'Ben').executeTakeFirstOrThrow()).id
    expect((await t.as('parent@example.com', 'PUT', `/api/events/${hike}/answers/${ben}`, { answer: 'yes' })).statusCode).toBe(404)
    await t.as('scheduler@example.com', 'PUT', `/api/events/${hike}`, { ...input, signupsOpen: false })
    expect((await t.as('parent@example.com', 'PUT', `/api/events/${hike}/answers/${mine}`, { answer: 'no' })).statusCode).toBe(409)
    expect((await t.as('leader@example.com', 'PUT', `/api/events/${hike}/answers/${mine}`, { answer: 'no' })).statusCode).toBe(204)
  })
  it('takes attendance as a whole list', async () => {
    expect((await t.as('roster@example.com', 'PUT', `/api/events/${hike}/attendance`, { memberIds: [mine] })).statusCode).toBe(403)
    expect((await t.as('scheduler@example.com', 'PUT', `/api/events/${hike}/attendance`, { memberIds: [mine, mine] })).statusCode).toBe(204)
    const roll = (await t.as('scheduler@example.com', 'GET', `/api/events/${hike}/roll`)).json()
    expect(roll.filter((r: { attended: boolean }) => r.attended).map((r: { firstName: string }) => r.firstName)).toEqual(['Ana'])
    await t.as('scheduler@example.com', 'PUT', `/api/events/${hike}/attendance`, { memberIds: [] })
    expect((await t.as('scheduler@example.com', 'GET', `/api/events/${hike}/roll`)).json().some((r: { attended: boolean }) => r.attended)).toBe(false)
    expect((await t.as('scheduler@example.com', 'DELETE', `/api/events/${hike}`)).statusCode).toBe(204)
  })
})

describe('keeping records', () => {
  it('refuses to remove an event with attendance on record', async () => {
    const res = await t.as('scheduler@example.com', 'DELETE', `/api/events/${eventId}`)
    expect([res.statusCode, res.json().error]).toEqual([409, 'This event has attendance, payments or forms on record. Cancel it instead of removing it.'])
  })
  it('keeps leader notes when saved by someone who cannot see them', async () => {
    await t.person('calendar@example.com', 'commissioner', ['schedule']) // runs the calendar without the roster: no leader is like that now
    const e = (await t.as('calendar@example.com', 'GET', `/api/events/${eventId}`)).json()
    expect(e.leaderNotes).toBeNull()
    const input = { title: e.title, kind: e.kind, startsAt: e.startsAt, endsAt: e.endsAt, allDay: e.allDay, location: e.location, status: e.status, description: e.description, leaderNotes: '', costYouthCents: e.costYouthCents, costLeaderCents: e.costLeaderCents, signupsOpen: e.signupsOpen, requirementIds: [] }
    expect((await t.as('calendar@example.com', 'PUT', `/api/events/${eventId}`, input)).statusCode).toBe(200)
    expect((await t.db.selectFrom('event').select('leader_notes').where('id', '=', eventId).executeTakeFirstOrThrow()).leader_notes).toBe('Medical forms in the blue binder')
  })
})

describe('bulk sign-off', () => {
  it('signs off an event\'s requirements for those who came, dated the event, leaving existing sign-offs', async () => {
    await t.db.insertInto('badge').values({ id: 'hikingtest', name: 'Hiking Test', short_name: 'Hiking', type: 'Staged (OAS)' }).execute()
    await t.db.insertInto('requirement').values([
      { id: 'hikingtest.1', badge_id: 'hikingtest', code: '1', position: 1, text: 'Plan a hike' },
      { id: 'hikingtest.2', badge_id: 'hikingtest', code: '2', position: 2, text: 'Hike 5 km' },
      { id: 'hikingtest.3', badge_id: 'hikingtest', code: '3', position: 3, text: 'Nights', auto_logic: 'tally:hikingtest.3-2' },
    ]).execute()
    await t.db.updateTable('event').set({ requirement_ids: ['hikingtest.1', 'hikingtest.2', 'hikingtest.3'] }).where('id', '=', eventId).execute()
    await t.db.insertInto('requirement_mark').values({ member_id: mine, requirement_id: 'hikingtest.1', state: 'done', at: new Date('2025-05-01T16:00:00Z'), recorded_by_person: null, st_outing_id: null }).execute()
    await t.person('badger@example.com', 'leader', ['basic', 'badges'])

    expect((await t.as('roster@example.com', 'GET', `/api/events/${eventId}/signoffs`)).statusCode).toBe(403)
    const view = (await t.as('badger@example.com', 'GET', `/api/events/${eventId}/signoffs`)).json()
    expect(view.requirements.map((r: { code: string; tally: boolean }) => [r.code, r.tally])).toEqual([['1', false], ['2', false], ['3', true]])
    expect(view.done).toEqual([[mine, 'hikingtest.1']])
    expect((await t.as('badger@example.com', 'POST', `/api/events/${eventId}/signoffs`, { requirementIds: ['hikingtest.3'], memberIds: [mine], notes: '' })).statusCode).toBe(400)

    const res = await t.as('badger@example.com', 'POST', `/api/events/${eventId}/signoffs`, { requirementIds: ['hikingtest.1', 'hikingtest.2'], memberIds: [mine], notes: '' })
    expect(res.json()).toEqual({ signed: 1, already: 1 })
    const marks = await t.db.selectFrom('requirement_mark').select(['requirement_id', 'at', 'event_id']).where('member_id', '=', mine).orderBy('requirement_id').execute()
    expect(marks.map((m) => [m.requirement_id, m.at.toISOString().slice(0, 10), m.event_id])).toEqual([['hikingtest.1', '2025-05-01', null], ['hikingtest.2', '2026-01-16', eventId]])
    const page = (await t.as('badger@example.com', 'GET', `/api/members/${mine}/badges/hikingtest`)).json()
    expect(page.requirements.find((r: { code: string }) => r.code === '2').mark.event).toMatchObject({ id: eventId, title: 'Winter camp' })
  })

  it('makes an event that repeats, and changes or removes one or all that follow', async () => {
    const base = { title: 'Weekly meeting', kind: 'Meeting', startsAt: '2027-03-02T00:00:00.000Z', endsAt: '2027-03-02T01:30:00.000Z', allDay: false, location: 'Hall', status: 'scheduled', description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, signupsOpen: true, requirementIds: [] }
    const admin = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown) => t.as('scheduler@example.com', method, url, body)
    expect((await admin('POST', '/api/events', { ...base, repeat: { weeks: 1, until: '2027-03-01' } })).statusCode).toBe(400)
    expect((await admin('POST', '/api/events', { ...base, repeat: { weeks: 1, until: '2029-03-01' } })).statusCode).toBe(400)
    // 7 p.m. in Toronto on Monday 1 March, weekly to the end of the month: five, across the clocks going forward on the 14th.
    const made = (await admin('POST', '/api/events', { ...base, repeat: { weeks: 1, until: '2027-03-29' } })).json()
    expect(made.made).toBe(5)
    const series = async () => (await t.db.selectFrom('event').select(['id', 'starts_at', 'ends_at', 'location', 'status']).where('title', 'like', 'Weekly meeting%').orderBy('starts_at').execute())
    let all = await series()
    expect(all.map((e) => e.starts_at.toISOString())).toEqual(['2027-03-02T00:00:00.000Z', '2027-03-09T00:00:00.000Z', '2027-03-15T23:00:00.000Z', '2027-03-22T23:00:00.000Z', '2027-03-29T23:00:00.000Z'])
    expect(all[4]!.ends_at!.toISOString()).toBe('2027-03-30T00:30:00.000Z')
    expect((await admin('GET', `/api/events/${all[1]!.id}`)).json().series).toEqual({ later: 3 })
    // Only the second moves hall; then the third and all after it start half an hour later, somewhere else.
    await admin('PUT', `/api/events/${all[1]!.id}`, { ...base, startsAt: all[1]!.starts_at.toISOString(), endsAt: all[1]!.ends_at!.toISOString(), location: 'Church' })
    await admin('PUT', `/api/events/${all[2]!.id}?scope=following`, { ...base, startsAt: '2027-03-15T23:30:00.000Z', endsAt: '2027-03-16T01:00:00.000Z', location: 'Park' })
    all = await series()
    expect(all.map((e) => e.location)).toEqual(['Hall', 'Church', 'Park', 'Park', 'Park'])
    expect(all.map((e) => e.starts_at.toISOString().slice(11, 16))).toEqual(['00:00', '00:00', '23:30', '23:30', '23:30'])
    expect(all[4]!.ends_at!.toISOString()).toBe('2027-03-30T01:00:00.000Z')
    // Removing the third and those after: the last has attendance, so it is cancelled and kept.
    const member = await t.db.selectFrom('member').select('id').limit(1).executeTakeFirstOrThrow()
    await t.db.insertInto('event_attendance').values({ event_id: all[4]!.id, member_id: member.id }).execute()
    expect((await admin('DELETE', `/api/events/${all[2]!.id}?scope=following`)).statusCode).toBe(204)
    all = await series()
    expect(all.map((e) => [e.location, e.status])).toEqual([['Hall', 'scheduled'], ['Church', 'scheduled'], ['Park', 'cancelled']])
  })
})
