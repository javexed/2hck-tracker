// An event for several sections: who it reaches, what each section pays, places on its sheet kept for one
// section, who may change it, and telling someone outside about it by email.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let sam: number, cal: number, camp: number
const CUBS = { 'x-section': '2' }
const at = (hours: number) => new Date(Date.now() + 5 * 86400000 + hours * 3600000).toISOString()
const body = (more: object = {}) => ({ title: 'Linking camp', kind: 'Camp', startsAt: at(0), endsAt: at(30), allDay: false, location: 'Camp Sample', status: 'scheduled', description: '<p>Bring a <b>mug</b>.</p>', leaderNotes: 'Gate code 1234', costYouthCents: 3500, costLeaderCents: 1000, requirementIds: [], signupsOpen: true, ...more })
const owed = async (member: number) => (await t.as('troop@example.com', 'GET', `/api/members/${member}/fees`)).json()

beforeAll(async () => {
  t = await setup('multisection', { messaging: 'test' })
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'schedule', 'money'])
  const scouter = async (email: string, section: number) => {
    const id = await t.person(email, 'leader', ['basic', 'schedule', 'money'])
    const m = (await t.db.insertInto('member').values({ first_name: email.split('@')[0]!, last_name: 'L', kind: 'leader', role: 'scouter', section_id: section }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.updateTable('person').set({ member_id: m }).where('id', '=', id).execute()
  }
  await scouter('troop@example.com', 3); await scouter('pack@example.com', 2); await scouter('colony@example.com', 1)
  const youth = async (first: string, section: number, parent: string) => {
    await t.person(parent, 'parent')
    const id = (await t.db.insertInto('member').values({ first_name: first, last_name: 'Y', kind: 'youth', role: 'scout', section_id: section }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.insertInto('member_viewer').values({ member_id: id, email: parent }).execute()
    return id
  }
  sam = await youth('Sam', 3, 'sams@example.com'); cal = await youth('Cal', 2, 'cals@example.com')
})
afterAll(async () => t?.close())

describe('an event for more than one section', () => {
  it('is run by the section that made it and is on the others’ calendars too', async () => {
    const made = await t.as('troop@example.com', 'POST', '/api/events', body({ alsoSections: [2, 99], sectionCosts: [{ sectionId: 2, youthCents: 2000, leaderCents: 0 }, { sectionId: 1, youthCents: 1, leaderCents: 1 }] }))
    expect(made.statusCode).toBe(201)
    camp = made.json().id
    const e = (await t.as('troop@example.com', 'GET', `/api/events/${camp}`)).json()
    expect(e.sections).toEqual([3, 2])
    expect(e.forSections.map((s: { name: string }) => s.name)).toEqual(['Scouts', 'Cubs'])
    // A cost for a section the event is not for is not kept.
    expect(e.sectionCosts).toEqual([{ sectionId: 2, youthCents: 2000, leaderCents: 0 }])
    const cubs = (await t.as('pack@example.com', 'GET', '/api/events')).json()
    expect(cubs.map((x: { id: number }) => x.id)).toContain(camp)
    expect((await t.as('colony@example.com', 'GET', '/api/events')).json().map((x: { id: number }) => x.id)).not.toContain(camp)
    expect((await t.as('colony@example.com', 'GET', `/api/events/${camp}`)).statusCode).toBe(404)
  })
  it('only the section running it, or someone who sees every section, changes or removes it', async () => {
    expect((await t.as('pack@example.com', 'GET', `/api/events/${camp}`)).json().may.edit).toBe(false)
    const no = await t.as('pack@example.com', 'PUT', `/api/events/${camp}`, body({ title: 'Ours now' }))
    expect([no.statusCode, no.json().error]).toEqual([403, 'Another section runs this event. Ask its Scouters to change it.'])
    expect((await t.as('pack@example.com', 'DELETE', `/api/events/${camp}`)).statusCode).toBe(403)
    // Saving without saying who it is for leaves that as it was.
    expect((await t.as('troop@example.com', 'PUT', `/api/events/${camp}`, body())).statusCode).toBe(200)
    const e = (await t.as('admin@example.com', 'GET', `/api/events/${camp}`, undefined, CUBS)).json()
    expect([e.sections, e.sectionCosts.length, e.may.edit]).toEqual([[3, 2], 1, true])
  })
  it('each family answers for its own youth, and each section pays its own amount', async () => {
    for (const [who, member] of [['sams@example.com', sam], ['cals@example.com', cal]] as const)
      expect((await t.as(who, 'PUT', `/api/events/${camp}/answers/${member}`, { answer: 'yes' })).statusCode).toBe(204)
    expect((await owed(sam)).balanceCents).toBe(3500)
    expect((await t.as('pack@example.com', 'GET', `/api/members/${cal}/fees`)).json().balanceCents).toBe(2000)
    // Free for the Cubs is a different amount too.
    await t.as('troop@example.com', 'PUT', `/api/events/${camp}`, body({ sectionCosts: [{ sectionId: 2, youthCents: 0, leaderCents: 0 }] }))
    expect((await t.as('pack@example.com', 'GET', `/api/members/${cal}/fees`)).json().balanceCents).toBe(0)
    await t.as('troop@example.com', 'PUT', `/api/events/${camp}`, body({ sectionCosts: [] }))
    expect((await t.as('pack@example.com', 'GET', `/api/members/${cal}/fees`)).json().balanceCents).toBe(3500)
  })
  it('a place on the sheet can be kept for one section’s youth', async () => {
    const sheet = (await t.as('troop@example.com', 'PUT', `/api/events/${camp}/shifts`, { hoursCount: false, shifts: [
      { title: 'Cubs: wash up', startsAt: null, endsAt: null, wanted: 2, sectionId: 2 }, { title: 'Carry wood', startsAt: null, endsAt: null, wanted: 2 }, { title: 'Beavers', startsAt: null, endsAt: null, wanted: 1, sectionId: 1 },
    ] })).json()
    // Beavers are not at this event: that place is for everyone.
    expect(sheet.shifts.map((s: { sectionId: number | null }) => s.sectionId)).toEqual([2, null, null])
    const [wash, wood] = sheet.shifts.map((s: { id: number }) => s.id)
    const seen = async (who: string) => (await t.as(who, 'GET', `/api/events/${camp}/shifts`)).json().shifts.map((s: { title: string }) => s.title)
    expect(await seen('sams@example.com')).toEqual(['Carry wood', 'Beavers'])
    expect(await seen('cals@example.com')).toEqual(['Cubs: wash up', 'Carry wood', 'Beavers'])
    const no = await t.as('sams@example.com', 'PUT', `/api/events/${camp}/shifts/${wash}/members/${sam}`, { on: true })
    expect([no.statusCode, no.json().error]).toEqual([409, 'That one is for another section.'])
    expect((await t.as('cals@example.com', 'PUT', `/api/events/${camp}/shifts/${wash}/members/${cal}`, { on: true })).statusCode).toBe(200)
    expect((await t.as('sams@example.com', 'PUT', `/api/events/${camp}/shifts/${wood}/members/${sam}`, { on: true })).statusCode).toBe(200)
    // No longer for the Cubs: the place kept for them is open to all.
    await t.as('troop@example.com', 'PUT', `/api/events/${camp}`, body({ alsoSections: [] }))
    expect(await seen('sams@example.com')).toEqual(['Cubs: wash up', 'Carry wood', 'Beavers'])
    await t.as('troop@example.com', 'PUT', `/api/events/${camp}`, body({ alsoSections: [2] }))
  })
  it('for Scouters only, it asks the Scouters of each section and no youth', async () => {
    const id = (await t.as('troop@example.com', 'POST', '/api/events', body({ title: 'Scouter social', leadersOnly: true, alsoSections: [1, 2, 4, 5, 6] }))).json().id
    expect((await t.as('colony@example.com', 'GET', '/api/events')).json().map((x: { id: number }) => x.id)).toContain(id)
    expect((await t.as('cals@example.com', 'GET', '/api/events')).json().map((x: { id: number }) => x.id)).not.toContain(id)
    expect((await t.as('cals@example.com', 'GET', `/api/events/${id}`)).statusCode).toBe(404)
  })
})

describe('sharing by email with someone outside', () => {
  it('sends what, when and where with the calendar file, and nothing private', async () => {
    const r = await t.as('troop@example.com', 'POST', `/api/events/${camp}/share`, { emails: ['Guest@Example.org ', 'guest@example.org'], note: 'Hope you can speak at the campfire.' })
    expect([r.statusCode, r.json()]).toEqual([200, { sent: ['guest@example.org'], held: [] }])
    const [mail, ...more] = await t.db.selectFrom('wire').selectAll().where('email', '=', 'guest@example.org').execute()
    expect(more).toEqual([])
    expect(mail!.subject).toContain('Linking camp')
    expect(mail!.body).toContain('troop is sharing a Scouts event with you.')
    expect(mail!.body).toContain('Hope you can speak at the campfire.')
    expect(mail!.body).toContain('Camp Sample')
    expect(mail!.body).toContain('Bring a mug.')
    for (const secret of ['Gate code', 'Sam Y', 'Cal Y', 'sams@', '/events/']) expect(mail!.body + mail!.attachment).not.toContain(secret)
    expect([mail!.attachment_name.endsWith('.ics'), mail!.attachment.includes('BEGIN:VEVENT')]).toEqual([true, true])
  })
  it('is for those who plan events, and wants real addresses', async () => {
    expect((await t.as('sams@example.com', 'POST', `/api/events/${camp}/share`, { emails: ['x@example.org'], note: '' })).statusCode).toBe(403)
    expect((await t.as('troop@example.com', 'POST', `/api/events/${camp}/share`, { emails: ['not an address'], note: '' })).statusCode).toBe(400)
  })
})
