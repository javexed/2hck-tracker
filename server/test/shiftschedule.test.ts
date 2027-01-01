// A sign-up sheet where families say every place they could take, and whoever plans events sets the schedule.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let sale: number, kim: number, lee: number, max: number
let am: number, noon: number, pm: number, tarp: number
const at = (hours: number) => new Date(Date.now() + 3 * 86400000 + hours * 3600000).toISOString()
const get = async (who: string) => (await t.as(who, 'GET', `/api/events/${sale}/shifts`)).json()
const offer = (who: string, shift: number, member: number, yes = true) => t.as(who, 'PUT', `/api/events/${sale}/shifts/${shift}/members/${member}`, { on: yes })
const assign = (shift: number, member: number, yes = true) => t.as('plan@example.com', 'PUT', `/api/events/${sale}/shifts/${shift}/assign/${member}`, { on: yes })
const post = (what: string, who = 'plan@example.com') => t.as(who, 'POST', `/api/events/${sale}/shifts/${what}`)
type S = { id: number; taken: number; people: { memberId: number }[]; offers: { memberId: number }[] }
const shape = (sheet: { shifts: S[] }) => Object.fromEntries(sheet.shifts.map((s) => [s.id, { on: s.people.map((p) => p.memberId).sort(), offers: s.offers.map((p) => p.memberId).sort() }]))
const mail = async (to: string) => (await t.db.selectFrom('wire').select(['subject', 'body']).where('channel', '=', 'email').where('email', '=', to).orderBy('id').execute())
const hours = async (member: number) => Number((await t.db.selectFrom('tally_entry').select('amount').where('event_id', '=', sale).where('member_id', '=', member).where('requirement_id', '=', 'chiefscoutsawardcp.C3').executeTakeFirst())?.amount ?? 0)

beforeAll(async () => {
  t = await setup('shiftschedule', { messaging: 'test' })
  await t.person('plan@example.com', 'leader', ['basic', 'schedule', 'messages'])
  for (const p of ['mum', 'dad', 'gran']) await t.person(`${p}@example.com`, 'parent')
  const youth = async (first: string, parent: string) => {
    const id = (await t.db.insertInto('member').values({ first_name: first, last_name: 'T', kind: 'youth', role: 'scout', section_id: 3 }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.insertInto('member_viewer').values({ member_id: id, email: parent }).execute()
    return id
  }
  kim = await youth('Kim', 'mum@example.com'); lee = await youth('Lee', 'dad@example.com'); max = await youth('Max', 'gran@example.com')
  await t.db.insertInto('badge').values({ id: 'chiefscoutsawardcp', name: "Chief Scout's Award", short_name: 'CSA', type: 'Award' }).execute()
  await t.db.insertInto('requirement').values({ id: 'chiefscoutsawardcp.C3', badge_id: 'chiefscoutsawardcp', code: 'C3', text: 'Service hours', position: 1 }).execute()
  sale = (await t.db.insertInto('event').values({ title: 'Apple Day', starts_at: new Date(at(0)), ends_at: new Date(at(6)), signups_open: true, service_hours: 1 }).returning('id').executeTakeFirstOrThrow()).id
  const made = (await t.as('plan@example.com', 'PUT', `/api/events/${sale}/shifts`, { hoursCount: true, decided: true, shifts: [
    { title: 'Morning', startsAt: at(0), endsAt: at(2), wanted: 1 }, { title: 'Noon', startsAt: at(1), endsAt: at(3), wanted: 1 },
    { title: 'Afternoon', startsAt: at(4), endsAt: at(6), wanted: 2 }, { title: 'Bring a tarp', startsAt: null, endsAt: null, wanted: 1 },
  ] })).json()
  ;[am, noon, pm, tarp] = made.shifts.map((s: S) => s.id)
  expect(made).toMatchObject({ decided: true, publishedAt: null })
})
afterAll(async () => t?.close())

describe('while offers are taken', () => {
  it('a family offers for every place it could take, past what is needed, and sees only its own offers', async () => {
    for (const [who, member, shifts] of [['mum@example.com', kim, [am, noon, pm]], ['dad@example.com', lee, [am, pm]], ['gran@example.com', max, [am, tarp]]] as const)
      for (const s of shifts) expect((await offer(who, s, member)).statusCode).toBe(200)
    expect((await offer('mum@example.com', am, lee)).statusCode).toBe(403)
    const mum = await get('mum@example.com')
    expect(shape(mum)).toEqual({ [am]: { on: [], offers: [kim] }, [noon]: { on: [], offers: [kim] }, [pm]: { on: [], offers: [kim] }, [tarp]: { on: [], offers: [] } })
    expect(mum.shifts.every((s: S) => s.taken === 0)).toBe(true)
    // An offer can be taken back.
    await offer('mum@example.com', noon, kim, false)
    await offer('mum@example.com', noon, kim)
    expect(shape(await get('plan@example.com'))[am]).toEqual({ on: [], offers: [kim, lee, max].sort() })
    expect(await hours(kim)).toBe(0)
  })
  it('only those who plan events set the schedule', async () => {
    expect((await t.as('mum@example.com', 'PUT', `/api/events/${sale}/shifts/${am}/assign/${kim}`, { on: true })).statusCode).toBe(403)
    expect((await post('suggest', 'mum@example.com')).statusCode).toBe(403)
    expect((await post('publish', 'mum@example.com')).statusCode).toBe(403)
  })
  it('a schedule is suggested: the hardest places first, spread fairly, nobody in two places at once', async () => {
    const s = shape((await post('suggest')).json())
    // Noon has only Kim; the tarp only Max; the morning then goes to Lee (Kim would be in two places at once); the afternoon takes both who offered.
    expect(s).toEqual({ [am]: { on: [lee], offers: [kim, max].sort() }, [noon]: { on: [kim], offers: [] }, [pm]: { on: [kim, lee].sort(), offers: [] }, [tarp]: { on: [max], offers: [] } })
    // The draft is not shown to a family, and nothing has been sent.
    expect(shape(await get('dad@example.com'))[am]).toEqual({ on: [], offers: [lee] })
    expect(await mail('dad@example.com')).toEqual([])
  })
  it('is changed by hand, and can be started again', async () => {
    expect(shape((await post('clear')).json())[pm]).toEqual({ on: [], offers: [kim, lee].sort() })
    await post('suggest')
    // Max takes the morning in place of Lee.
    expect((await assign(am, lee, false)).statusCode).toBe(200)
    const now = (await assign(am, max)).json()
    expect(shape(now)[am]).toEqual({ on: [max], offers: [kim, lee].sort() })
    expect(now.toTell).toBe(3)
  })
})

describe('once the schedule is sent', () => {
  it('each family is told its own places, once', async () => {
    const sent = (await post('publish')).json()
    expect(sent).toMatchObject({ told: 3, unreached: [] })
    expect(sent.sheet.publishedAt).toBeTruthy()
    expect(sent.sheet.toTell).toBe(0)
    const [mum] = await mail('mum@example.com')
    expect(mum!.subject).toBe('Schedule: Apple Day')
    expect(mum!.body).toMatch(/Kim T is on:\n- .+: Noon\n- .+: Afternoon/)
    expect((await mail('gran@example.com'))[0]!.body).toMatch(/Max T is on:\n- .+: Morning\n- Bring a tarp/)
    expect((await post('publish')).json().told).toBe(0)
    expect((await mail('mum@example.com')).length).toBe(1)
    // Now the family sees its places, and the hours count.
    expect(shape(await get('mum@example.com'))[noon]).toEqual({ on: [kim], offers: [] })
    await t.db.insertInto('event_attendance').values({ event_id: sale, member_id: kim }).execute()
    await t.as('plan@example.com', 'PUT', `/api/events/${sale}/shifts`, { hoursCount: true, shifts: (await get('plan@example.com')).shifts.map((s: { id: number; title: string; startsAt: string | null; endsAt: string | null; wanted: number }) => ({ id: s.id, title: s.title, startsAt: s.startsAt, endsAt: s.endsAt, wanted: s.wanted })) })
    expect(await hours(kim)).toBe(4)
  })
  it('a family cannot drop its place, and takes one still open, first come', async () => {
    expect((await offer('mum@example.com', noon, kim, false)).json().error).toMatch(/ask a Scouter/)
    // The afternoon wanted two and has two; the morning is full.
    expect((await offer('gran@example.com', pm, max)).json().error).toBe('That one is full.')
    await assign(pm, lee, false)
    expect((await offer('gran@example.com', pm, max)).statusCode).toBe(200)
    expect(shape(await get('plan@example.com'))[pm]!.on).toEqual([kim, max].sort())
  })
  it('a change is told only to those it touches', async () => {
    // Lee lost the afternoon above; Max took a place himself and needs no telling.
    expect((await get('plan@example.com')).toTell).toBe(1)
    const sent = (await post('publish')).json()
    expect(sent.told).toBe(1)
    const dad = await mail('dad@example.com')
    expect(dad.at(-1)!.subject).toBe('Schedule changed: Apple Day')
    expect(dad.at(-1)!.body).toContain('Lee T is no longer on a shift.')
    expect((await mail('gran@example.com')).length).toBe(1)
  })
})

describe('a sheet that is first come, first served', () => {
  it('works as before, and offers go when a sheet is switched back', async () => {
    const list = (await get('plan@example.com')).shifts.map((s: { id: number; title: string; startsAt: string | null; endsAt: string | null; wanted: number }) => ({ id: s.id, title: s.title, startsAt: s.startsAt, endsAt: s.endsAt, wanted: s.wanted }))
    const back = (await t.as('plan@example.com', 'PUT', `/api/events/${sale}/shifts`, { hoursCount: true, decided: false, shifts: list })).json()
    expect(back).toMatchObject({ decided: false, publishedAt: null, toTell: 0 })
    expect(back.shifts.every((s: S) => s.offers.length === 0)).toBe(true)
    expect((await offer('mum@example.com', noon, kim, false)).statusCode).toBe(200)
    expect(shape(await get('plan@example.com'))[noon]!.on).toEqual([])
    expect((await post('suggest')).statusCode).toBe(404)
  })
})
