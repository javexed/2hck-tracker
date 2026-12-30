// The home page's tasks, the scout → parent → leader badge flow, and the team inbox.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { importCatalogue } from '../src/import/catalogue.js'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number, eventId: number
const soon = (days: number, hours = 0) => new Date(Date.now() + days * 86400000 + hours * 3600000)

beforeAll(async () => {
  t = await setup('home')
  await importCatalogue(t.db, {
    MetaData: [{ badgeid: 'campingskills1', name: 'Camping Skills 1', type: 'Staged', programs: '1', requirements: '1&2' }],
    Requirements: [
      { badgeid: 'campingskills1', requirementid: 'campingskills1.1', requirement: '1', description: 'Pack a bag', weight: 100 },
      { badgeid: 'campingskills1', requirementid: 'campingskills1.2', requirement: '2', description: 'Pitch a tent', weight: 100 },
    ],
  })
  await t.person('all@example.com', 'leader', ['basic', 'badges', 'schedule', 'money', 'messages'])
  await t.person('plain@example.com', 'leader', ['basic'])
  // Every leader has the leader's permissions whatever is ticked; a committee member has only what is ticked.
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('gc@example.com', 'commissioner')
  await t.person('mum@example.com', 'parent')
  await t.person('other@example.com', 'parent')
  kim = (await t.db.insertInto('member').values({ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()).id
  const scout = await t.person('kim@example.com', 'youth')
  await t.db.updateTable('person').set({ member_id: kim }).where('id', '=', scout).execute()
  await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'mum@example.com' }).execute()
  eventId = (await t.db.insertInto('event').values({ title: 'Spring camp', starts_at: soon(10), ends_at: soon(12), cost_youth_cents: 4000, signups_open: true }).returning('id').executeTakeFirstOrThrow()).id
})
afterAll(async () => t?.close())
const home = async (email: string) => (await t.as(email, 'GET', '/api/home')).json()

describe('a family\'s home page', () => {
  it('asks for an answer, then for the consent form and the fee', async () => {
    const before = await home('mum@example.com')
    expect(before.answers).toMatchObject([{ title: 'Spring camp', costCents: 4000, youth: [{ memberId: kim, firstName: 'Kim' }] }])
    expect([before.consents, before.owing, before.team]).toEqual([[], [], null])
    await t.as('mum@example.com', 'PUT', `/api/events/${eventId}/answers/${kim}`, { answer: 'yes' })
    await t.db.insertInto('activity_form').values({ event_id: eventId, needs_consent: true, status: 'draft' }).execute()
    const after = await home('mum@example.com')
    expect(after.answers).toEqual([])
    expect(after.consents).toMatchObject([{ title: 'Spring camp', firstName: 'Kim' }])
    expect(after.owing).toEqual([{ memberId: kim, firstName: 'Kim', cents: 4000 }])
    expect(after.upcoming[0]).toMatchObject({ title: 'Spring camp', going: ['Kim'] })
    expect((await home('other@example.com')).answers).toEqual([])
  })

  it('lists a parent\'s own youth for their progress, in name order, and nobody else\'s', async () => {
    expect((await home('mum@example.com')).children).toEqual([{ memberId: kim, firstName: 'Kim', section: 'Scouts', sectionKey: 'scouts' }])
    const cub = (await t.db.insertInto('member').values({ first_name: 'Ali', last_name: 'K', kind: 'youth', role: 'scout', section_id: 2 }).returning('id').executeTakeFirstOrThrow()).id
    const gone = (await t.db.insertInto('member').values({ first_name: 'Bo', last_name: 'K', kind: 'youth', role: 'scout', status: 'withdrawn' }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.insertInto('member_viewer').values([{ member_id: cub, email: 'mum@example.com' }, { member_id: gone, email: 'mum@example.com' }]).execute()
    expect((await home('mum@example.com')).children.map((c: { firstName: string; section: string }) => `${c.firstName} ${c.section}`)).toEqual(['Ali Cubs', 'Kim Scouts'])
    expect((await home('other@example.com')).children).toEqual([])
    expect((await home('kim@example.com')).children).toEqual([])
    expect((await t.as('mum@example.com', 'GET', `/api/members/${cub}/progress`)).statusCode).toBe(200)
    expect((await t.as('other@example.com', 'GET', `/api/members/${cub}/progress`)).statusCode).toBe(404)
  })
})

describe('scout, then parent, then leader', () => {
  const mark = (email: string, state: string, notes = '') => t.as(email, 'PUT', `/api/members/${kim}/requirements/campingskills1.1`, { state, on: '2027-01-10', notes })
  const how = async (email: string) => (await t.as(email, 'GET', `/api/members/${kim}/badges/campingskills1`)).json().requirements[0].how
  it('a scout\'s "done" waits for a parent', async () => {
    expect((await mark('kim@example.com', 'ready', 'Packed for the hike')).statusCode).toBe(200)
    expect(await how('kim@example.com')).toBe('claimed')
    expect((await home('kim@example.com')).confirm).toEqual([]) // not the scout's to confirm
    expect((await home('mum@example.com')).confirm).toMatchObject([{ firstName: 'Kim', badgeName: 'Camping Skills 1', code: '1', notes: 'Packed for the hike' }])
    expect((await mark('kim@example.com', 'done')).statusCode).toBe(403)
  })
  it('a parent confirms it, and it goes to the leaders', async () => {
    expect((await mark('mum@example.com', 'ready')).statusCode).toBe(200)
    expect(await how('mum@example.com')).toBe('ready')
    expect((await home('mum@example.com')).confirm).toEqual([])
    await mark('kim@example.com', 'ready') // the scout marking again does not undo the parent's word
    expect(await how('kim@example.com')).toBe('ready')
    expect((await home('all@example.com')).team.review).toEqual([{ memberId: kim, name: 'Kim K', count: 1, badgeId: 'campingskills1' }])
    expect((await mark('all@example.com', 'done')).statusCode).toBe(200)
    expect((await home('all@example.com')).team.review).toEqual([])
  })
})

describe('the team inbox', () => {
  let id: number
  it('takes a scout\'s message to every leader with "messages", and shows it to the parents', async () => {
    const made = await t.as('kim@example.com', 'POST', '/api/threads', { subject: 'Can I bring my own tent?', body: 'I have a two-person one.' })
    expect(made.statusCode).toBe(201)
    id = made.json().id
    expect((await home('all@example.com')).team.inbox).toEqual([{ id, subject: 'Can I bring my own tent?', from: 'kim' }])
    expect((await t.as('mum@example.com', 'GET', '/api/threads')).json().map((x: { id: number }) => x.id)).toEqual([id])
    expect((await t.as('other@example.com', 'GET', `/api/threads/${id}`)).statusCode).toBe(404)
    expect((await home('plain@example.com')).team.inbox).toEqual([{ id, subject: 'Can I bring my own tent?', from: 'kim' }])
    expect((await t.as('roster@example.com', 'GET', '/api/threads')).json()).toEqual([])
    expect((await home('roster@example.com')).team.inbox).toBeNull()
  })
  it('an answer from the team shows on the family\'s home page; writing back reopens it', async () => {
    const answered = (await t.as('all@example.com', 'POST', `/api/threads/${id}/replies`, { body: 'Yes, bring it.' })).json()
    expect([answered.status, answered.messages.map((m: { fromTeam: boolean }) => m.fromTeam)]).toEqual(['answered', [false, true]])
    expect((await home('kim@example.com')).replies).toEqual([{ id, subject: 'Can I bring my own tent?' }])
    expect((await home('mum@example.com')).replies).toHaveLength(1)
    expect((await home('all@example.com')).team.inbox).toEqual([])
    expect((await t.as('mum@example.com', 'POST', `/api/threads/${id}/replies`, { body: 'Thanks!' })).json().status).toBe('waiting')
    expect((await t.as('mum@example.com', 'POST', `/api/threads/${id}/close`)).statusCode).toBe(403)
    expect((await t.as('all@example.com', 'POST', `/api/threads/${id}/close`)).json().status).toBe('closed')
  })
})

describe('a leader\'s home page', () => {
  it('lists what each permission is for', async () => {
    const all = (await home('all@example.com')).team
    expect(all.events).toMatchObject([{ title: 'Spring camp', needs: ['Application form not submitted', '1 consent form missing'] }])
    expect(all.owing).toEqual({ people: 1, cents: 4000 })
    expect(all.approve).toBeNull()
    expect((await home('plain@example.com')).team).toEqual(all)
    expect((await home('roster@example.com')).team).toMatchObject({ review: null, events: null, inbox: null, owing: null })
    await t.db.updateTable('activity_form').set({ status: 'submitted' }).where('event_id', '=', eventId).execute()
    expect((await home('gc@example.com')).team.approve).toMatchObject([{ title: 'Spring camp' }])
  })
})
