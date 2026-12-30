// Activity forms: leaders fill in and submit, the commissioner decides.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ACTIVITY_CHECKLIST } from 'shared'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let eventId: number, leader: number
const all = ACTIVITY_CHECKLIST.map(([k]) => k)

beforeAll(async () => {
  t = await setup('forms', { messaging: 'test' })
  await t.person('scheduler@example.com', 'leader', ['basic', 'schedule'])
  await t.person('gc@example.com', 'commissioner')
  await t.person('parent@example.com', 'parent')
  leader = (await t.db.insertInto('member').values({ first_name: 'Lee', last_name: 'L', kind: 'leader', role: 'scouter' }).returning('id').executeTakeFirstOrThrow()).id
  eventId = (await t.db.insertInto('event').values({ title: 'Paddle', starts_at: new Date('2026-06-12T22:00:00Z') }).returning('id').executeTakeFirstOrThrow()).id
})
afterAll(async () => t?.close())

describe('activity forms', () => {
  const input = () => ({ checklist: all.slice(0, 3), risk: 'medium', program: 'Canoe trip', transportation: 'Parents driving', leaderInCharge: leader, needsConsent: true, emergencyContact: 'Sam Home, 905-555-0100', international: false, tripSummary: '', tourPermit: false, twoScouter: true })
  it('are hidden from families and only editable with "schedule"', async () => {
    expect((await t.as('parent@example.com', 'GET', `/api/events/${eventId}/form`)).statusCode).toBe(403)
    expect((await t.as('gc@example.com', 'PUT', `/api/events/${eventId}/form`, input())).statusCode).toBe(403)
    expect((await t.as('gc@example.com', 'GET', `/api/events/${eventId}/form`)).json()).toMatchObject({ form: null, may: { edit: false, decide: false }, suggested: null })
  })
  it('cannot be submitted until complete', async () => {
    await t.as('scheduler@example.com', 'PUT', `/api/events/${eventId}/form`, input())
    const res = await t.as('scheduler@example.com', 'POST', `/api/events/${eventId}/form/submit`)
    expect([res.statusCode, res.json().error]).toEqual([400, 'Still needed: 16 checklist items.'])
    // The form says what it still needs before anyone presses submit; those who cannot edit it are not told.
    expect((await t.as('scheduler@example.com', 'GET', `/api/events/${eventId}/form`)).json().missing).toEqual(['16 checklist items'])
    expect((await t.as('gc@example.com', 'GET', `/api/events/${eventId}/form`)).json().missing).toEqual([])
  })
  it('takes "does not apply" for the items that may not, and nothing else', async () => {
    const but = all.filter((k) => k !== 'parentforms' && k !== 'riskassessed')
    const f = (await t.as('scheduler@example.com', 'PUT', `/api/events/${eventId}/form`, { ...input(), checklist: but, notApplicable: ['parentforms', 'riskassessed', but[0]] })).json().form
    expect(f.notApplicable).toEqual(['parentforms'])
    // The committee line is the tracker's to answer: submitting is the notice, so it is never stored as ticked or asked for.
    expect(f.checklist).not.toContain('gcnotified')
    const res = await t.as('scheduler@example.com', 'POST', `/api/events/${eventId}/form/submit`)
    expect([res.statusCode, res.json().error]).toEqual([400, 'Still needed: one checklist item.'])
  })
  it('says what the tracker already shows is done', async () => {
    const known = () => t.as('scheduler@example.com', 'GET', `/api/events/${eventId}/form`).then((r) => r.json().suggested.known.map((k: { key: string }) => k.key))
    expect(await known()).not.toContain('hospitallocated')
    await t.db.updateTable('event').set({ hospital: 'General, 1 Main St', risks: JSON.stringify([{ risk: 'Cold', plan: 'Warm up.', lead: '' }]) }).where('id', '=', eventId).execute()
    expect(await known()).toEqual(expect.arrayContaining(['hospitallocated', 'hazardsidentified', 'riskassessed']))
    // An evening that ends after midnight UTC is not a night away; a leaders-only event has no parents to brief.
    const social = await t.db.insertInto('event').values({ title: 'Gathering', starts_at: new Date('2027-01-02T22:00:00Z'), ends_at: new Date('2027-01-03T03:00:00Z'), leaders_only: true }).returning('id').executeTakeFirstOrThrow()
    const s = (await t.as('scheduler@example.com', 'GET', `/api/events/${social.id}/form`)).json().suggested
    expect([s.nights, s.risk]).toEqual([0, null])
    expect(s.known.filter((k: { notApplicable: boolean }) => k.notApplicable).map((k: { key: string }) => k.key)).toEqual(['parentsbriefed', 'parentforms', 'ageappropriate', 'youthprepared'])
  })
  it('go to the commissioner, who approves or sends back with a note', async () => {
    await t.as('scheduler@example.com', 'PUT', `/api/events/${eventId}/form`, { ...input(), checklist: all })
    expect((await t.as('scheduler@example.com', 'POST', `/api/events/${eventId}/form/submit`)).json().form.status).toBe('submitted')
    expect((await t.as('gc@example.com', 'GET', '/api/forms?status=submitted')).json().map((f: { title: string }) => f.title)).toEqual(['Paddle'])
    expect((await t.as('scheduler@example.com', 'POST', `/api/events/${eventId}/form/decision`, { approve: true, note: '' })).statusCode).toBe(403)
    expect((await t.as('gc@example.com', 'POST', `/api/events/${eventId}/form/decision`, { approve: false, note: '' })).statusCode).toBe(400)
    const back = (await t.as('gc@example.com', 'POST', `/api/events/${eventId}/form/decision`, { approve: false, note: 'Add the put-in point' })).json()
    expect([back.form.status, back.form.decided.note]).toEqual(['returned', 'Add the put-in point'])
    // The commissioner was told it was waiting; the leader is told what was decided.
    const mail = await t.db.selectFrom('wire').select(['email', 'subject', 'body']).orderBy('id').execute()
    expect(mail.map((m) => [m.email, m.subject.split(':')[0]])).toEqual([['gc@example.com', 'Activity form to approve'], ['scheduler@example.com', 'Activity form sent back']])
    expect(mail[1]!.body).toContain('Add the put-in point')
    expect(mail[0]!.body).toContain(`https://tracker.example.com/events/${eventId}/form`)
    await t.as('scheduler@example.com', 'PUT', `/api/events/${eventId}/form`, { ...input(), checklist: all, program: 'Canoe trip from the north launch' })
    await t.as('scheduler@example.com', 'POST', `/api/events/${eventId}/form/submit`)
    const ok = (await t.as('gc@example.com', 'POST', `/api/events/${eventId}/form/decision`, { approve: true, note: '' })).json()
    expect([ok.form.status, ok.form.leaderInCharge.name]).toEqual(['approved', 'Lee L'])
  })
  it('go back to a draft when changed after approval', async () => {
    const f = (await t.as('scheduler@example.com', 'PUT', `/api/events/${eventId}/form`, { ...input(), checklist: all, risk: 'high' })).json().form
    expect([f.status, f.decided, f.submitted]).toEqual(['draft', null, null])
  })
  it('can be approved by the Group Committee too, who see no more than the commissioner', async () => {
    await t.person('committee@example.com', 'committee')
    await t.as('scheduler@example.com', 'POST', `/api/events/${eventId}/form/submit`)
    expect((await t.as('committee@example.com', 'GET', '/api/home')).json().team.approve.map((x: { eventId: number }) => x.eventId)).toEqual([eventId])
    const ok = (await t.as('committee@example.com', 'POST', `/api/events/${eventId}/form/decision`, { approve: true, note: 'While the commissioner is away' })).json()
    expect([ok.form.status, ok.form.decided.by]).toEqual(['approved', 'committee (Group Committee, for the Group Commissioner)'])
    expect((await t.as('committee@example.com', 'GET', '/api/members')).json()).toEqual([])
    expect((await t.as('committee@example.com', 'GET', '/api/fees')).statusCode).toBe(403)
    expect((await t.as('committee@example.com', 'GET', '/api/people')).statusCode).toBe(403)
    const told = await t.db.selectFrom('wire').select('email').where('subject', 'like', 'Activity form to approve%').orderBy('id', 'desc').limit(2).execute()
    expect(told.map((x) => x.email).sort()).toEqual(['committee@example.com', 'gc@example.com'])
  })
})

describe('what the form knows already', () => {
  let camp: number, kid: number
  const all2 = ACTIVITY_CHECKLIST.map(([k]) => k)
  it('suggests the program, the risk from the nights, and lists who is going', async () => {
    camp = (await t.db.insertInto('event').values({ title: 'Long camp', starts_at: new Date('2027-07-02T22:00:00Z'), ends_at: new Date('2027-07-05T18:00:00Z'), location: 'Lake', description: 'Four days at the lake' }).returning('id').executeTakeFirstOrThrow()).id
    kid = (await t.db.insertInto('member').values({ first_name: 'Kai', last_name: 'K', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.insertInto('event_signup').values([{ event_id: camp, member_id: kid, answer: 'yes' }, { event_id: camp, member_id: leader, answer: 'yes' }]).execute()
    const v = (await t.as('scheduler@example.com', 'GET', `/api/events/${camp}/form`)).json()
    expect(v.suggested).toMatchObject({ program: 'Four days at the lake', nights: 3, risk: 'high', leaderInCharge: leader })
    expect(v.attendees.map((a: { name: string; consent: string | null }) => [a.name, a.consent])).toEqual([['Lee L', null], ['Kai K', null]])
    expect((await t.as('gc@example.com', 'GET', `/api/events/${camp}/form`)).json().suggested).toBeNull()
  })
  it('needs an emergency contact and the two-Scouter confirmation, and a summary for a trip abroad', async () => {
    const input = { checklist: all2, risk: 'high', program: 'Four days', transportation: '', leaderInCharge: leader, needsConsent: true, emergencyContact: '', international: true, tripSummary: '', tourPermit: true, twoScouter: false }
    await t.as('scheduler@example.com', 'PUT', `/api/events/${camp}/form`, input)
    expect((await t.as('scheduler@example.com', 'POST', `/api/events/${camp}/form/submit`)).json().error).toBe('Still needed: an emergency contact, the two-Scouter confirmation, the trip summary.')
    const saved = (await t.as('scheduler@example.com', 'PUT', `/api/events/${camp}/form`, { ...input, emergencyContact: 'Sam Home, 905-555-0100', twoScouter: true, tripSummary: 'Across the border and back' })).json()
    expect(saved.attendees.find((a: { name: string }) => a.name === 'Kai K').consent).toBe('missing')
    expect(saved.form).toMatchObject({ international: true, tourPermit: true, twoScouter: true })
  })
  it('keeps what was submitted, and says when the event has changed since', async () => {
    await t.as('admin@example.com', 'GET', '/api/me')
    const sent = (await t.as('scheduler@example.com', 'POST', `/api/events/${camp}/form/submit`)).json()
    expect([sent.form.status, sent.eventChanged]).toEqual(['submitted', false])
    await t.db.updateTable('event').set({ location: 'River' }).where('id', '=', camp).execute()
    await t.db.deleteFrom('event_signup').where('event_id', '=', camp).where('member_id', '=', kid).execute()
    const later = (await t.as('gc@example.com', 'GET', `/api/events/${camp}/form`)).json()
    expect([later.event.location, later.eventChanged, later.attendees.length]).toEqual(['Lake', true, 2])
    // The next form starts with this one's emergency contact.
    const next = (await t.db.insertInto('event').values({ title: 'Day hike', starts_at: new Date('2027-08-01T13:00:00Z') }).returning('id').executeTakeFirstOrThrow()).id
    expect((await t.as('scheduler@example.com', 'GET', `/api/events/${next}/form`)).json().suggested).toMatchObject({ emergencyContact: 'Sam Home, 905-555-0100', risk: null, nights: 0 })
  })
  it('lets an administrator set the troop heading', async () => {
    await t.person('admin@example.com', 'leader', ['administer', 'basic'])
    const details = { council: 'Central', area: 'East', group: '1st Sample', section: 'Troop' }
    expect((await t.as('scheduler@example.com', 'PUT', '/api/troop', details)).statusCode).toBe(403)
    expect((await t.as('admin@example.com', 'PUT', '/api/troop', details)).json()).toEqual(details)
    expect((await t.as('scheduler@example.com', 'GET', `/api/events/${camp}/form`)).json().heading.group).toBe('')  // submitted before it was set
  })
})
