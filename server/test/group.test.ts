// The Group Commissioner and the Group Committee: the overview, writing to Scouters only, incidents.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let gathering = 0
beforeAll(async () => {
  t = await setup('group')
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'messages'])
  await t.person('mum@example.com', 'parent')
  const m = await t.db.insertInto('member').values([{ first_name: 'Lee', last_name: 'L', kind: 'leader', role: 'scouter' }, { first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }]).returning('id').execute()
  await t.db.insertInto('member_email').values({ member_id: m[0]!.id, email: 'lee@example.com' }).execute()
  await t.db.insertInto('member_viewer').values({ member_id: m[1]!.id, email: 'mum@example.com' }).execute()
  await t.as('admin@example.com', 'POST', '/api/people', { email: 'kev@example.com', name: 'Kev C', role: 'committee', memberId: 0, permissions: [], active: true })
  gathering = (await t.db.insertInto('event').values({ title: 'Gathering', starts_at: new Date(Date.now() + 5 * 86400_000), signups_open: true, leaders_only: true }).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('event_signup').values({ event_id: gathering, member_id: m[0]!.id, answer: 'yes' }).execute()
  const q = await t.db.insertInto('qualification').values({ name: 'Police check', short: 'PRC', category: 'Screening', term_years: 3, required: true }).returning('id').executeTakeFirstOrThrow()
  await t.db.insertInto('member_qualification').values({ member_id: m[0]!.id, qualification_id: q.id, expires_on: new Date(Date.now() + 20 * 86400_000).toISOString().slice(0, 10) }).execute()
})
afterAll(async () => t?.close())
const msg = (kind: string) => ({ subject: 'Hello', body: 'Hi all.', smsText: '', urgent: false, audience: { kind } })

describe('the commissioner and the committee', () => {
  it('see the troop in totals; nobody else does', async () => {
    expect((await t.as('admin@example.com', 'GET', '/api/group')).statusCode).toBe(403)
    expect((await t.as('mum@example.com', 'GET', '/api/group')).statusCode).toBe(403)
    const g = (await t.as('kev@example.com', 'GET', '/api/group')).json()
    expect(g.numbers).toEqual({ youth: 1, leaders: 1, patrols: 0 })
    expect(g.lapsing).toEqual([expect.objectContaining({ name: 'Lee L', what: 'PRC', state: 'soon' })])
    expect(g.coming).toEqual([expect.objectContaining({ title: 'Gathering', youth: 0, leaders: 1 })])
  })
  it('are asked on their home page whether they are coming', async () => {
    const home = (await t.as('kev@example.com', 'GET', '/api/home')).json()
    expect(home.team.group).toMatchObject({ invited: [expect.objectContaining({ title: 'Gathering' })], lapsing: 1, incidents: 0 })
    const me = home.team.group.invited[0].memberId
    expect((await t.as('kev@example.com', 'PUT', `/api/events/${gathering}/answers/${me}`, { answer: 'yes' })).statusCode).toBe(204)
    expect((await t.as('kev@example.com', 'GET', '/api/home')).json().team.group.invited).toEqual([])
  })
  it('write to Scouters and to each other, never to families, and see only what they sent', async () => {
    for (const kind of ['everyone', 'families', 'members']) expect((await t.as('kev@example.com', 'POST', '/api/messages', msg(kind))).statusCode).toBe(403)
    expect((await t.as('kev@example.com', 'POST', '/api/messages/preview', { kind: 'families' })).statusCode).toBe(403)
    expect((await t.as('kev@example.com', 'POST', '/api/messages/preview', { kind: 'scouters' })).json()).toMatchObject({ people: 2 })
    await t.as('admin@example.com', 'POST', '/api/messages', msg('families'))
    const sent = await t.as('kev@example.com', 'POST', '/api/messages', msg('leaders'))
    expect(sent.statusCode).toBe(201)
    const mine = (await t.as('kev@example.com', 'GET', '/api/messages')).json()
    expect(mine.map((x: { id: number }) => x.id)).toEqual([sent.json().id])
    expect((await t.as('kev@example.com', 'GET', `/api/messages/${sent.json().id - 1}`)).statusCode).toBe(404)
    expect((await t.as('admin@example.com', 'GET', '/api/messages')).json()).toHaveLength(2)
    expect((await t.as('kev@example.com', 'GET', '/api/templates')).statusCode).toBe(403)
  })
  it('review incidents that leaders record', async () => {
    const incident = { happenedOn: '2026-12-20', eventId: null, kind: 'injury', title: 'Cut finger', what: 'A small cut while whittling.', action: 'Cleaned and bandaged.' }
    expect((await t.as('kev@example.com', 'POST', '/api/incidents', incident)).statusCode).toBe(403)
    expect((await t.as('mum@example.com', 'GET', '/api/incidents')).statusCode).toBe(403)
    const made = (await t.as('admin@example.com', 'POST', '/api/incidents', incident)).json()
    expect(made.may).toEqual({ record: true, review: false, report: false })
    const id = made.incidents[0].id
    expect((await t.as('admin@example.com', 'PUT', `/api/incidents/${id}/review`, { note: '' })).statusCode).toBe(403)
    expect((await t.as('kev@example.com', 'GET', '/api/home')).json().team.group.incidents).toBe(1)
    const done = (await t.as('kev@example.com', 'PUT', `/api/incidents/${id}/review`, { note: 'Parents told.' })).json()
    expect(done.incidents[0]).toMatchObject({ reviewedBy: 'Kev C', reviewNote: 'Parents told.' })
    expect((await t.as('kev@example.com', 'GET', '/api/home')).json().team.group.incidents).toBe(0)
  })
})

describe('leaving people out of one message', () => {
  it('sends to the audience without them, and says so', async () => {
    const all = (await t.as('admin@example.com', 'POST', '/api/messages/preview', { kind: 'scouters' })).json()
    expect(all.everyone.map((m: { name: string }) => m.name).sort()).toEqual(['Kev C', 'Lee L'])
    const kev = all.everyone.find((m: { name: string }) => m.name === 'Kev C').id
    const fewer = (await t.as('admin@example.com', 'POST', '/api/messages/preview', { kind: 'scouters', exceptIds: [kev] })).json()
    expect(fewer).toMatchObject({ people: 1, label: 'Leaders, commissioner and committee (1 left out)' })
    expect(fewer.everyone).toHaveLength(2)
    const sent = await t.as('admin@example.com', 'POST', '/api/messages', { ...msg('scouters'), audience: { kind: 'scouters', exceptIds: [kev] } })
    const to = await t.db.selectFrom('message_delivery').select('email').where('message_id', '=', sent.json().id).execute()
    expect(to.map((d) => d.email)).toEqual(['lee@example.com'])
  })
})

describe('an invitation to a leaders-only event', () => {
  it('is refused when youth are in the audience', async () => {
    const r = await t.as('admin@example.com', 'POST', '/api/messages', { ...msg('everyone'), inviteEventId: gathering })
    expect(r.statusCode).toBe(400)
    expect((await t.as('admin@example.com', 'POST', '/api/messages', { ...msg('scouters'), inviteEventId: gathering })).statusCode).toBe(201)
  })
})

describe('"not yet answered" for a leaders-only event', () => {
  it('means the leaders, the commissioner and the committee, not the youth', async () => {
    await t.db.deleteFrom('event_signup').where('event_id', '=', gathering).execute()
    const p = (await t.as('admin@example.com', 'POST', '/api/messages/preview', { kind: 'event_unanswered', eventId: gathering })).json()
    expect(p.everyone.map((m: { name: string }) => m.name).sort()).toEqual(['Kev C', 'Lee L'])
    expect((await t.as('admin@example.com', 'POST', '/api/messages', { ...msg('event_unanswered'), audience: { kind: 'event_unanswered', eventId: gathering }, inviteEventId: gathering })).statusCode).toBe(201)
  })
})

describe('choosing how a message goes out', () => {
  it('sends by email only, or by text only to those who take texts', async () => {
    await t.as('lee@example.com', 'GET', '/api/me')
    const channelsOf = async (id: number) => (await t.db.selectFrom('message_delivery').select('channel').where('message_id', '=', id).orderBy('channel').execute()).map((d) => d.channel)
    expect((await t.as('admin@example.com', 'POST', '/api/messages', { ...msg('leaders'), smsText: 'Hi', channels: 'sms' })).statusCode).toBe(400) // nobody takes texts
    await t.db.insertInto('contact_preference').values({ email: 'lee@example.com', sms: 'all', phone: t.seal.seal('+19055550111') }).execute()
    const text = await t.as('admin@example.com', 'POST', '/api/messages', { ...msg('leaders'), smsText: 'Hi', channels: 'sms' })
    expect(await channelsOf(text.json().id)).toEqual(['sms'])
    const mail = await t.as('admin@example.com', 'POST', '/api/messages', { ...msg('leaders'), smsText: 'Hi', channels: 'email' })
    expect(await channelsOf(mail.json().id)).toEqual(['email'])
    const both = await t.as('admin@example.com', 'POST', '/api/messages', { ...msg('leaders'), smsText: 'Hi' })
    expect(await channelsOf(both.json().id)).toEqual(['email', 'sms'])
  })
})

describe('a leaders-only event and youth', () => {
  it('keeps no answer for a youth, and shows none', async () => {
    const kim = (await t.db.selectFrom('member').select('id').where('first_name', '=', 'Kim').executeTakeFirstOrThrow()).id
    expect((await t.as('admin@example.com', 'PUT', `/api/events/${gathering}/answers/${kim}`, { answer: 'no' })).statusCode).toBe(409)
    await t.db.insertInto('event_signup').values({ event_id: gathering, member_id: kim, answer: 'no' }).execute()
    const people = (await t.as('admin@example.com', 'GET', `/api/events/${gathering}`)).json().people
    expect(people.some((p: { kind: string }) => p.kind === 'youth')).toBe(false)
  })
})
