// The group's sections: a Scouter sees their own, those who administer switch between all, and each has its own members, small groups and calendar.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const CUBS = { 'x-section': '2' }
const youth = (first: string) => ({
  firstName: first, lastName: 'Tester', kind: 'youth', role: 'scout', patrolId: null, status: 'active',
  birthdate: '2015-05-01', joinedOn: '2024-09-10', leftOn: null, scoutingSince: null, membershipNumber: null, photoConsent: true, emails: [],
})
const names = (res: { json: () => { firstName: string }[] }) => res.json().map((m) => m.firstName).sort()

beforeAll(async () => {
  t = await setup('sections')
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'schedule', 'messages', 'badges'])
  await t.person('commissioner@example.com', 'commissioner')
  const akela = await t.person('akela@example.com', 'leader', ['basic', 'schedule'])
  await t.person('family@example.com', 'parent')
  expect((await t.as('admin@example.com', 'POST', '/api/members', youth('Scout'))).statusCode).toBe(201)
  const cub = await t.as('admin@example.com', 'POST', '/api/members', youth('Cub'), CUBS)
  expect(cub.statusCode).toBe(201)
  const leader = await t.as('admin@example.com', 'POST', '/api/members', { ...youth('Akela'), kind: 'leader', role: 'scouter' }, CUBS)
  await t.db.updateTable('person').set({ member_id: leader.json().id }).where('id', '=', akela).execute()
  await t.db.insertInto('member_viewer').values({ member_id: cub.json().id, email: 'family@example.com' }).execute()
})
afterAll(async () => t?.close())

describe('sections', () => {
  it('are all open to someone who administers, starting in Scouts, with a switch', async () => {
    const me = (await t.as('admin@example.com', 'GET', '/api/me')).json()
    expect(me.section).toBe(3)
    expect(me.sections.map((s: { key: string }) => s.key)).toEqual(['beavers', 'cubs', 'scouts', 'venturers', 'rovers', 'group'])
    expect((await t.as('admin@example.com', 'GET', '/api/me', undefined, CUBS)).json().section).toBe(2)
  })
  it('keep their members apart', async () => {
    expect(names(await t.as('admin@example.com', 'GET', '/api/members'))).toEqual(['Scout'])
    expect(names(await t.as('admin@example.com', 'GET', '/api/members', undefined, CUBS))).toEqual(['Akela', 'Cub'])
  })
  it('are just their own for a Scouter, whatever is asked for', async () => {
    const me = (await t.as('akela@example.com', 'GET', '/api/me', undefined, { 'x-section': '3' })).json()
    expect(me.section).toBe(2)
    expect(me.sections.map((s: { key: string }) => s.key)).toEqual(['cubs'])
    expect(names(await t.as('akela@example.com', 'GET', '/api/members', undefined, { 'x-section': '3' }))).toEqual(['Akela', 'Cub'])
  })
  it('have small groups of their own, and the same name can be used in two', async () => {
    expect((await t.as('admin@example.com', 'POST', '/api/patrols', { name: 'Red' })).statusCode).toBe(201)
    expect((await t.as('admin@example.com', 'POST', '/api/patrols', { name: 'Red' }, CUBS)).statusCode).toBe(201)
    expect((await t.as('admin@example.com', 'POST', '/api/patrols', { name: 'Red' }, CUBS)).statusCode).toBe(409)
    expect((await t.as('akela@example.com', 'GET', '/api/patrols')).json()).toHaveLength(1)
  })
  it('have a calendar each: an event made in Cubs shows there and to a Cub family, not in Scouts', async () => {
    const event = { title: 'Pack meeting', kind: 'Meeting', startsAt: new Date(Date.now() + 5 * 86400000).toISOString(), endsAt: null, allDay: false, location: 'Hall', status: 'scheduled', description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, costGuestCents: 0, signupsOpen: true, requirementIds: [] }
    const made = await t.as('akela@example.com', 'POST', '/api/events', event)
    expect(made.statusCode).toBe(201)
    const titles = async (who: string, headers = {}) => (await t.as(who, 'GET', '/api/events', undefined, headers)).json().map((e: { title: string }) => e.title)
    expect(await titles('akela@example.com')).toEqual(['Pack meeting'])
    expect(await titles('family@example.com')).toEqual(['Pack meeting'])
    expect(await titles('admin@example.com')).toEqual([])
    expect(await titles('admin@example.com', CUBS)).toEqual(['Pack meeting'])
  })
  it('keep saved lists and the box of badges apart', async () => {
    const [scout] = (await t.as('admin@example.com', 'GET', '/api/members')).json()
    expect((await t.as('admin@example.com', 'POST', '/api/lists', { name: 'Helpers', memberIds: [scout.id] })).json()).toHaveLength(1)
    expect((await t.as('admin@example.com', 'GET', '/api/lists', undefined, CUBS)).json()).toEqual([])
    await t.db.insertInto('badge').values({ id: 'knots', name: 'Knots', short_name: 'Knots', type: 'badge', category: 'x' } as never).execute()
    expect((await t.as('admin@example.com', 'PUT', '/api/inventory/knots', { onHand: 4, minimum: 0 })).json().badges[0].onHand).toBe(4)
    expect((await t.as('admin@example.com', 'GET', '/api/inventory', undefined, CUBS)).json().badges).toEqual([])
    expect((await t.as('admin@example.com', 'PUT', '/api/inventory/knots', { onHand: 9, minimum: 0 }, CUBS)).json().badges[0].onHand).toBe(9)
    expect((await t.as('admin@example.com', 'GET', '/api/inventory')).json().badges[0].onHand).toBe(4)
  })
  it('give the Commissioner one section at a time, and with the Group in view all of them', async () => {
    const numbers = async (section: string) => (await t.as('commissioner@example.com', 'GET', '/api/group', undefined, { 'x-section': section })).json().numbers
    expect(await numbers('3')).toMatchObject({ youth: 1, leaders: 0 })
    expect(await numbers('2')).toMatchObject({ youth: 1, leaders: 1 })
    expect(await numbers('6')).toMatchObject({ youth: 2, leaders: 1 })
  })
  it('do not open to a Scouter of another section by address either', async () => {
    const [scout] = (await t.as('admin@example.com', 'GET', '/api/members')).json()
    const [cub] = (await t.as('akela@example.com', 'GET', '/api/members')).json().filter((m: { firstName: string }) => m.firstName === 'Cub')
    expect((await t.as('akela@example.com', 'GET', `/api/members/${cub.id}`)).statusCode).toBe(200)
    expect((await t.as('akela@example.com', 'GET', `/api/members/${scout.id}`)).statusCode).toBe(404)
    expect((await t.as('akela@example.com', 'GET', `/api/members/${scout.id}/progress`)).statusCode).toBe(404)
    expect((await t.as('admin@example.com', 'GET', `/api/members/${scout.id}`)).statusCode).toBe(200)
    const event = { ...{ title: 'Pack meeting', kind: 'Meeting', startsAt: new Date(Date.now() + 5 * 86400000).toISOString(), endsAt: null, allDay: false, location: 'Hall', status: 'scheduled', description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, costGuestCents: 0, signupsOpen: true, requirementIds: [] }, title: 'Troop night' }
    const made = await t.as('admin@example.com', 'POST', '/api/events', event)
    if (made.statusCode === 201) {
      expect((await t.as('akela@example.com', 'GET', `/api/events/${made.json().id}`)).statusCode).toBe(404)
      expect((await t.as('family@example.com', 'GET', `/api/events/${made.json().id}`)).statusCode).toBe(404)
      expect((await t.as('admin@example.com', 'GET', `/api/events/${made.json().id}`)).statusCode).toBe(200)
    } else expect(made.statusCode).toBe(201)
  })
  it('take event suggestions from Scouts, not from Cubs', async () => {
    const [scout] = (await t.as('admin@example.com', 'GET', '/api/members')).json()
    const [cub] = (await t.as('admin@example.com', 'GET', '/api/members', undefined, CUBS)).json().filter((m: { firstName: string }) => m.firstName === 'Cub')
    const s = await t.person('scout@example.com', 'youth'), c = await t.person('cub@example.com', 'youth')
    await t.db.updateTable('person').set({ member_id: scout.id }).where('id', '=', s).execute()
    await t.db.updateTable('person').set({ member_id: cub.id }).where('id', '=', c).execute()
    const at = new Date(Date.now() + 9 * 86400000).toISOString()
    const idea = { title: 'Night hike', kind: 'Other Activity', startsAt: at, endsAt: at, location: 'Pine Park', why: 'To see the stars.', costYouthCents: 0, bring: '', leads: '', timetable: [], areas: ['outdoors'], requirementIds: [] }
    expect((await t.as('cub@example.com', 'POST', '/api/proposals', idea)).statusCode).toBe(403)
    expect((await t.as('scout@example.com', 'POST', '/api/proposals', idea)).statusCode).not.toBe(403)
  })
  it('let a Scouter be added to a second section: both to pick from, its work on the home page, its records opened in it', async () => {
    const event = { title: 'Troop camp', kind: 'Camp', startsAt: new Date(Date.now() + 9 * 86400000).toISOString(), endsAt: new Date(Date.now() + 11 * 86400000).toISOString(), allDay: false, location: 'Woods', status: 'scheduled', description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, costGuestCents: 0, signupsOpen: true, requirementIds: [] }
    const camp = (await t.as('admin@example.com', 'POST', '/api/events', event)).json().id
    const akela = (await t.db.selectFrom('person').select('member_id').where('email', '=', 'akela@example.com').executeTakeFirstOrThrow()).member_id!
    expect((await t.as('akela@example.com', 'PUT', `/api/members/${akela}/sections/3`)).statusCode).toBe(403)
    const stays = await t.as('admin@example.com', 'PUT', `/api/members/${akela}/sections/3`)
    expect(stays.json().map((x: { name: string; home: boolean }) => [x.name, x.home])).toEqual([['Cubs', true], ['Scouts', false]])
    const me = (await t.as('akela@example.com', 'GET', '/api/me')).json()
    expect(me.section).toBe(2)
    expect(me.sections.map((x: { key: string }) => x.key)).toEqual(['cubs', 'scouts'])
    // In Cubs, the home page says what Scouts has waiting.
    const home = (await t.as('akela@example.com', 'GET', '/api/home')).json()
    expect(home.elsewhere.map((x: { name: string; events: { title: string }[] }) => [x.name, x.events.map((e) => e.title)])).toEqual([['Scouts', ['Troop camp']]])
    expect((await t.as('akela@example.com', 'GET', '/api/home', undefined, { 'x-section': '3' })).json().elsewhere).toEqual([])
    // A Scouts event opened while in Cubs: answered as Scouts, and the page is told.
    const opened = await t.as('akela@example.com', 'GET', `/api/events/${camp}`)
    expect(opened.statusCode).toBe(200)
    expect(opened.headers['x-section']).toBe('3')
    expect((await t.as('akela@example.com', 'GET', `/api/events/${camp}`, undefined, { 'x-section': '3' })).headers['x-section']).toBeUndefined()
    // One calendar for both, when asked.
    const titles = async (path: string) => (await t.as('akela@example.com', 'GET', path)).json().map((e: { title: string }) => e.title).sort()
    expect(await titles('/api/events')).toEqual(['Pack meeting'])
    expect(await titles('/api/events?all=true')).toEqual(expect.arrayContaining(['Pack meeting', 'Troop camp']))
    // Taken off again: Scouts is closed as before. Where their record sits is not ended this way.
    expect((await t.as('admin@example.com', 'DELETE', `/api/members/${akela}/sections/2`)).statusCode).toBe(400)
    expect((await t.as('admin@example.com', 'DELETE', `/api/members/${akela}/sections/3`)).json()).toHaveLength(1)
    expect((await t.as('akela@example.com', 'GET', '/api/me')).json().sections.map((x: { key: string }) => x.key)).toEqual(['cubs'])
    expect((await t.as('akela@example.com', 'GET', `/api/events/${camp}`)).statusCode).toBe(404)
  })
  it('do not make a Scouter of a parent: a Cub Scouter with a youth in Scouts works in Cubs only, and still sees their own youth', async () => {
    const [scout] = (await t.as('admin@example.com', 'GET', '/api/members')).json()
    await t.db.insertInto('member_viewer').values({ member_id: scout.id, email: 'akela@example.com' }).execute()
    const me = (await t.as('akela@example.com', 'GET', '/api/me')).json()
    expect(me.sections.map((x: { key: string }) => x.key)).toEqual(['cubs'])
    expect(names(await t.as('akela@example.com', 'GET', '/api/members', undefined, { 'x-section': '3' }))).toEqual(['Akela', 'Cub'])
    expect((await t.as('akela@example.com', 'GET', `/api/members/${scout.id}`)).statusCode).toBe(200)
    await t.db.deleteFrom('member_viewer').where('email', '=', 'akela@example.com').execute()
  })
})
