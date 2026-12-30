// The camp plan: timetable, suggestions from scouts, duties and lists, copying from an earlier camp.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let camp = 0
let next = 0
let closed = 0
const block = (over: Record<string, unknown> = {}) => ({ day: 0, starts: '19:00', ends: '20:00', kind: 'activity', title: 'Set up tents', notes: '', lead: '', menu: '', shopping: '', area: '', requirementIds: [], ...over })

beforeAll(async () => {
  t = await setup('camp')
  await t.person('lead@example.com', 'leader', ['basic', 'schedule'])
  await t.person('helper@example.com', 'committee', ['basic']) // every leader runs the calendar; a committee member given the roster alone does not
  await t.person('kim@example.com', 'youth')
  await t.person('sam@example.com', 'youth')
  await t.person('mum@example.com', 'parent')
  await t.db.insertInto('patrol').values({ name: 'Wolves' }).execute()
  await t.db.insertInto('badge').values({ id: 'b1', name: 'Camping', short_name: 'Camping', type: 'badge' }).execute()
  await t.db.insertInto('requirement').values({ id: 'b1.1', badge_id: 'b1', code: '1', text: 'Pitch a tent', position: 1 }).execute()
  const day = (n: number) => new Date(Date.parse('2027-01-15T23:00:00Z') + n * 86400_000)
  camp = (await t.db.insertInto('event').values({ title: 'Winter camp', kind: 'Camp', starts_at: day(0), ends_at: day(2) }).returning('id').executeTakeFirstOrThrow()).id
  next = (await t.db.insertInto('event').values({ title: 'Spring camp', kind: 'Camp', starts_at: day(90), ends_at: day(91) }).returning('id').executeTakeFirstOrThrow()).id
  closed = (await t.db.insertInto('event').values({ title: 'Scouters only', starts_at: day(5), leaders_only: true }).returning('id').executeTakeFirstOrThrow()).id
  const m = await t.db.insertInto('member').values({ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()
  await t.db.insertInto('event_signup').values({ event_id: camp, member_id: m.id, answer: 'yes' }).execute()
})
afterAll(async () => t?.close())

const plan = async (who: string, id = camp) => (await t.as(who, 'GET', `/api/events/${id}/camp`)).json()

describe('the camp plan', () => {
  it('starts empty, covering the days of the event', async () => {
    const p = await plan('mum@example.com')
    expect(p).toMatchObject({ firstDay: '2027-01-15', days: 3, blocks: [], roster: [], going: { youth: 1, adults: 0 }, may: { edit: false, suggest: false, lists: false }, patrols: [], sources: [], tents: [], rides: [], goingNames: { youth: [], adults: [] } })
    expect((await plan('lead@example.com')).patrols).toEqual(['Wolves'])
    expect((await t.as('mum@example.com', 'GET', `/api/events/${closed}/camp`)).statusCode).toBe(404)
  })

  it('takes a block from a leader who runs the calendar, and nobody else', async () => {
    expect((await t.as('mum@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block())).statusCode).toBe(403)
    expect((await t.as('helper@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block())).statusCode).toBe(403)
    expect((await t.as('lead@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block({ starts: '7pm' }))).statusCode).toBe(400)
    const made = await t.as('lead@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block({ area: 'outdoors', requirementIds: ['b1.1', 'nothing.9'] }))
    expect(made.statusCode).toBe(201)
    const p = await plan('kim@example.com')
    expect(p.blocks).toHaveLength(1)
    expect(p.blocks[0]).toMatchObject({ title: 'Set up tents', status: 'agreed', by: '', requirements: [{ id: 'b1.1', badgeName: 'Camping', code: '1' }] })
    // What the block works toward counts for the event too.
    const e = await t.db.selectFrom('event').select(['requirement_ids', 'areas']).where('id', '=', camp).executeTakeFirstOrThrow()
    expect(e).toEqual({ requirement_ids: ['b1.1'], areas: ['outdoors'] })
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json()).toMatchObject({ campBlocks: 1, campSuggested: 0 })
  })

  it('keeps a scout\'s block as a suggestion until a leader agrees', async () => {
    const made = (await t.as('kim@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block({ day: 1, starts: '09:00', ends: '', title: 'Snow shelters', area: 'creative' }))).json()
    let p = await plan('sam@example.com')
    expect(p.may).toEqual({ edit: false, suggest: true, lists: true })
    expect(p.blocks.find((b: { id: number }) => b.id === made.id)).toMatchObject({ status: 'suggested', by: 'kim', mine: false })
    // Another scout cannot change it; its own scout can.
    expect((await t.as('sam@example.com', 'PUT', `/api/events/${camp}/camp/blocks/${made.id}`, block({ title: 'Mine now' }))).statusCode).toBe(403)
    expect((await t.as('kim@example.com', 'PUT', `/api/events/${camp}/camp/blocks/${made.id}`, block({ day: 1, starts: '09:30', title: 'Quinzhees', area: 'creative' }))).statusCode).toBe(200)
    expect((await t.as('kim@example.com', 'POST', `/api/events/${camp}/camp/blocks/${made.id}/accept`)).statusCode).toBe(403)
    expect((await t.db.selectFrom('event').select('areas').where('id', '=', camp).executeTakeFirstOrThrow()).areas).toEqual(['outdoors'])
    expect((await t.as('lead@example.com', 'POST', `/api/events/${camp}/camp/blocks/${made.id}/accept`)).statusCode).toBe(200)
    expect((await t.as('lead@example.com', 'POST', `/api/events/${camp}/camp/blocks/${made.id}/accept`)).statusCode).toBe(409)
    p = await plan('kim@example.com')
    expect(p.blocks.find((b: { id: number }) => b.id === made.id)).toMatchObject({ status: 'agreed', title: 'Quinzhees', starts: '09:30' })
    expect((await t.db.selectFrom('event').select('areas').where('id', '=', camp).executeTakeFirstOrThrow()).areas.sort()).toEqual(['creative', 'outdoors'])
    // Agreed, it is no longer the scout's to change.
    expect((await t.as('kim@example.com', 'DELETE', `/api/events/${camp}/camp/blocks/${made.id}`)).statusCode).toBe(403)
  })

  it('lets a scout suggest a change to a block, which takes its place when agreed', async () => {
    const first = (await plan('kim@example.com')).blocks[0]
    const change = (await t.as('sam@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block({ starts: '19:30', ends: '20:30', title: 'Set up tents and tarps', replaces: first.id }))).json()
    expect((await t.as('sam@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block({ replaces: 9999 }))).statusCode).toBe(400)
    expect((await plan('lead@example.com')).blocks.find((b: { id: number }) => b.id === change.id)).toMatchObject({ replaces: first.id, status: 'suggested', by: 'sam' })
    expect((await t.as('lead@example.com', 'POST', `/api/events/${camp}/camp/blocks/${change.id}/accept`)).json()).toEqual({ id: first.id })
    const p = await plan('lead@example.com')
    expect(p.blocks).toHaveLength(2)
    expect(p.blocks[0]).toMatchObject({ id: first.id, starts: '19:30', title: 'Set up tents and tarps', status: 'agreed' })
    // A suggestion a leader declines, or its scout withdraws, is gone.
    const other = (await t.as('sam@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block({ title: 'Movie night' }))).json()
    expect((await t.as('sam@example.com', 'DELETE', `/api/events/${camp}/camp/blocks/${other.id}`)).statusCode).toBe(204)
    expect((await plan('lead@example.com')).blocks).toHaveLength(2)
  })

  it('keeps a meal\'s menu and shopping, and drops them from anything else', async () => {
    await t.as('lead@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block({ day: 1, starts: '08:00', ends: '', kind: 'meal', title: 'Breakfast', menu: 'Pancakes', shopping: 'Pancake mix\nSyrup' }))
    await t.as('lead@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block({ day: 2, starts: '10:00', kind: 'other', title: 'Pack up', menu: 'x', shopping: 'y' }))
    const blocks = (await plan('mum@example.com')).blocks
    expect(blocks.find((b: { title: string }) => b.title === 'Breakfast')).toMatchObject({ menu: 'Pancakes', shopping: 'Pancake mix\nSyrup' })
    expect(blocks.find((b: { title: string }) => b.title === 'Pack up')).toMatchObject({ menu: '', shopping: '' })
    expect(blocks.map((b: { day: number }) => b.day)).toEqual([0, 1, 1, 2])
  })

  it('saves the duties and what to bring for leaders', async () => {
    const lists = { roster: [{ duty: 'Cooking', who: ['Wolves', 'Bears', ''] }], gearPersonal: ['Sleeping bag', ' Mess kit '], gearTroop: [{ item: 'Stoves', who: 'Lee', packed: true }] }
    expect((await t.as('mum@example.com', 'PUT', `/api/events/${camp}/camp/lists`, lists)).statusCode).toBe(403)
    expect((await t.as('helper@example.com', 'PUT', `/api/events/${camp}/camp/lists`, lists)).statusCode).toBe(403)
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}/camp/lists`, lists)).statusCode).toBe(200)
    expect(await plan('mum@example.com')).toMatchObject({ roster: lists.roster, gearPersonal: ['Sleeping bag', 'Mess kit'], gearTroop: lists.gearTroop })
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}/camp/lists`, { ...lists, gearPersonal: [] })).statusCode).toBe(200)
    expect((await plan('mum@example.com')).gearPersonal).toEqual([])
  })

  it('keeps tents and rides for the Scouters to set, and shows a family only its own', async () => {
    const lists = { roster: [{ duty: 'Cooking', who: ['Wolves', 'Bears', ''] }], gearPersonal: [], gearTroop: [{ item: 'Stoves', who: 'Lee', packed: true }] }
    const tents = [{ name: 'Tent 1', who: ['Kim K', ' Kim K ', 'Alex A'] }, { name: 'Tent 2', who: ['Bo B'] }]
    const rides = [{ driver: 'Lee', seats: 4, who: ['Kim K'], note: ' Church lot, 6 p.m. ' }, { driver: 'Pat', seats: 3, who: ['Bo B'], note: '' }]
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}/camp/lists`, { ...lists, tents, rides })).statusCode).toBe(200)
    let p = await plan('lead@example.com')
    expect(p.tents).toEqual([{ name: 'Tent 1', who: ['Kim K', 'Alex A'] }, { name: 'Tent 2', who: ['Bo B'] }])
    expect(p.rides[0]).toEqual({ driver: 'Lee', seats: 4, who: ['Kim K'], note: 'Church lot, 6 p.m.' })
    expect(p.goingNames).toEqual({ youth: ['Kim K'], adults: [] })
    // A scout fills in duties and gear; what they send for tents and rides is left aside.
    expect((await t.as('sam@example.com', 'PUT', `/api/events/${camp}/camp/lists`, { ...lists, roster: [{ duty: 'Dishes', who: ['Bears', '', ''] }], tents: [], rides: [] })).statusCode).toBe(200)
    p = await plan('sam@example.com')
    expect(p.roster).toEqual([{ duty: 'Dishes', who: ['Bears', '', ''] }])
    expect(p.tents).toHaveLength(2)
    expect(p.rides).toHaveLength(2)
    // Saving without them leaves them as they are.
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}/camp/lists`, lists)).statusCode).toBe(200)
    expect((await plan('lead@example.com')).tents).toHaveLength(2)
    // A parent: nothing until their own youth is in one.
    expect(await plan('mum@example.com')).toMatchObject({ tents: [], rides: [], goingNames: { youth: [], adults: [] } })
    const kim = await t.db.selectFrom('member').select('id').where('first_name', '=', 'Kim').executeTakeFirstOrThrow()
    await t.db.insertInto('member_viewer').values({ member_id: kim.id, email: 'mum@example.com' }).execute()
    p = await plan('mum@example.com')
    expect(p.tents.map((x: { name: string }) => x.name)).toEqual(['Tent 1'])
    expect(p.rides.map((x: { driver: string }) => x.driver)).toEqual(['Lee'])
  })

  it('copies an earlier camp\'s plan into one that has none', async () => {
    await t.as('kim@example.com', 'POST', `/api/events/${camp}/camp/blocks`, block({ title: 'Still an idea' }))
    expect((await plan('lead@example.com', next)).sources).toEqual([expect.objectContaining({ id: camp, title: 'Winter camp' })])
    expect((await t.as('kim@example.com', 'POST', `/api/events/${next}/camp/copy`, { from: camp })).statusCode).toBe(403)
    expect((await t.as('lead@example.com', 'POST', `/api/events/${next}/camp/copy`, { from: closed })).statusCode).toBe(400)
    expect((await t.as('lead@example.com', 'POST', `/api/events/${next}/camp/copy`, { from: camp })).statusCode).toBe(200)
    const p = await plan('lead@example.com', next)
    expect(p.blocks.map((b: { title: string }) => b.title)).toEqual(['Set up tents and tarps', 'Breakfast', 'Quinzhees', 'Pack up'])
    expect(p.days).toBe(3) // the plan runs a day past this shorter camp, and shows it
    expect(p.gearTroop).toEqual([{ item: 'Stoves', who: 'Lee', packed: false }])
    expect((await t.db.selectFrom('event').select('areas').where('id', '=', next).executeTakeFirstOrThrow()).areas).toEqual(['creative'])
    expect((await t.as('lead@example.com', 'POST', `/api/events/${next}/camp/copy`, { from: camp })).statusCode).toBe(409)
  })
})
