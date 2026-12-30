// Messages: who they reach, each person's choice of texts, and what is recorded while sending is off.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { phoneOf } from '../src/routes/messages.js'

let t: Awaited<ReturnType<typeof setup>>
let ana: number, ben: number, lee: number, patrol: number, eventId: number

beforeAll(async () => {
  t = await setup('messages')
  await t.person('writer@example.com', 'leader', ['basic', 'messages'])
  await t.person('medic@example.com', 'leader', ['basic', 'messages', 'private'])
  await t.person('leader@example.com', 'leader', ['basic'])
  // Every leader writes to the troop and sees private details; these two, not being leaders, have only what is ticked.
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('clerk@example.com', 'committee', ['basic', 'messages'])
  await t.person('mum@example.com', 'parent')
  patrol = (await t.db.insertInto('patrol').values({ name: 'Owls' }).returning('id').executeTakeFirstOrThrow()).id
  const m = await t.db.insertInto('member').values([
    { first_name: 'Ana', last_name: 'A', kind: 'youth', role: 'scout', patrol_id: patrol },
    { first_name: 'Ben', last_name: 'B', kind: 'youth', role: 'scout' },
    { first_name: 'Lee', last_name: 'L', kind: 'leader', role: 'scouter' },
    { first_name: 'Old', last_name: 'O', kind: 'youth', role: 'scout', status: 'withdrawn' },
  ]).returning('id').execute()
  ;[ana, ben, lee] = m.map((x) => x.id) as [number, number, number]
  await t.db.insertInto('member_email').values([{ member_id: ana, email: 'ana@example.com' }, { member_id: lee, email: 'lee@example.com' }, { member_id: m[3]!.id, email: 'old@example.com' }]).execute()
  await t.db.insertInto('member_viewer').values([{ member_id: ana, email: 'mum@example.com' }, { member_id: ana, email: 'dad@example.com' }]).execute()
  eventId = (await t.db.insertInto('event').values({ title: 'Hike', starts_at: new Date('2027-05-01T13:00:00Z') }).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('event_signup').values({ event_id: eventId, member_id: ana, answer: 'yes' }).execute()
})
afterAll(async () => t?.close())

describe('how to reach me', () => {
  it('reads phone numbers', () => {
    expect([phoneOf('(905) 555-0123'), phoneOf('1 905 555 0123'), phoneOf('555-0123'), phoneOf('123-456-7890')]).toEqual(['+19055550123', '+19055550123', null, null])
  })
  it('starts as email only, and texts need a number', async () => {
    expect((await t.as('mum@example.com', 'GET', '/api/contact')).json()).toEqual({ email: 'mum@example.com', sms: 'none', phone: '', reminders: 'on', digest: false, quiet: true })
    expect((await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'urgent', phone: '' })).statusCode).toBe(400)
    expect((await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'urgent', phone: 'call me' })).statusCode).toBe(400)
    expect((await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'urgent', phone: '905 555 0123' })).json()).toEqual({ email: 'mum@example.com', sms: 'urgent', phone: '905-555-0123', reminders: 'on', digest: false, quiet: true })
    const row = await t.db.selectFrom('contact_preference').selectAll().where('email', '=', 'mum@example.com').executeTakeFirstOrThrow()
    expect(row.consent_at).toBeInstanceOf(Date)
    expect(row.phone!.toString('latin1')).not.toContain('9055550123') // sealed at rest
  })
})

describe('messages', () => {
  const input = (audience: object, more: object = {}) => ({ audience, subject: 'Hike on Saturday', body: 'Meet at the hall at 9.', smsText: 'Hike Sat 9am at the hall', urgent: false, ...more })
  it('are for leaders with "messages" only', async () => {
    expect((await t.as('roster@example.com', 'POST', '/api/messages/preview', { kind: 'everyone' })).statusCode).toBe(403)
    expect((await t.as('leader@example.com', 'POST', '/api/messages/preview', { kind: 'everyone' })).statusCode).toBe(200)
    expect((await t.as('mum@example.com', 'POST', '/api/messages', input({ kind: 'everyone' }))).statusCode).toBe(403)
    expect((await t.as('mum@example.com', 'GET', '/api/messages')).statusCode).toBe(403)
  })
  it('reach a scout and always the parents; texts by each person\'s choice', async () => {
    const all = (await t.as('writer@example.com', 'POST', '/api/messages/preview', { kind: 'everyone' })).json()
    expect(all).toMatchObject({ label: 'Everyone', people: 3, emails: 4, texts: 0, textsIfUrgent: 1, unreachable: ['Ben B'] })
    expect((await t.as('writer@example.com', 'POST', '/api/messages/preview', { kind: 'patrol', patrolId: patrol })).json()).toMatchObject({ label: 'Owls patrol', people: 1, emails: 3 })
    expect((await t.as('writer@example.com', 'POST', '/api/messages/preview', { kind: 'leaders' })).json()).toMatchObject({ people: 1, emails: 1 })
    expect((await t.as('writer@example.com', 'POST', '/api/messages/preview', { kind: 'event_going', eventId })).json()).toMatchObject({ label: 'Going to Hike', people: 1 })
    expect((await t.as('writer@example.com', 'POST', '/api/messages/preview', { kind: 'event_unanswered', eventId })).json()).toMatchObject({ people: 1, emails: 0, unreachable: ['Ben B'] })
    expect((await t.as('writer@example.com', 'POST', '/api/messages/preview', { kind: 'patrol' })).statusCode).toBe(400)
    expect((await t.as('writer@example.com', 'POST', '/api/messages', input({ kind: 'members', memberIds: [ben] }))).statusCode).toBe(400)
  })
  it('are recorded per address, held while sending is off', async () => {
    const plain = (await t.as('writer@example.com', 'POST', '/api/messages', input({ kind: 'families' }))).json()
    const urgent = (await t.as('writer@example.com', 'POST', '/api/messages', input({ kind: 'families' }, { urgent: true }))).json()
    const list = (await t.as('writer@example.com', 'GET', '/api/messages')).json()
    expect(list.map((m: { id: number; emails: number; texts: number; held: boolean }) => [m.id, m.emails, m.texts, m.held])).toEqual([[urgent.id, 3, 1, true], [plain.id, 3, 0, true]])
    const seen = (await t.as('clerk@example.com', 'GET', `/api/messages/${urgent.id}`)).json()
    expect(seen.deliveries.map((d: { channel: string; to: string; status: string }) => `${d.channel} ${d.to} ${d.status}`)).toEqual([
      'email a•••@example.com held', 'email d•••@example.com held', 'email m•••@example.com held', 'sms •••-•••-0123 held',
    ])
    const full = (await t.as('medic@example.com', 'GET', `/api/messages/${urgent.id}`)).json()
    expect(full.deliveries.map((d: { to: string }) => d.to)).toEqual(['ana@example.com', 'dad@example.com', 'mum@example.com', '905-555-0123'])
    expect(full.deliveries[0].about).toBe('Ana A')
  })
})
