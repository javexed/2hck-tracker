// Test mode: what would be sent is written down in full, replies can be made up, nothing leaves.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
type Item = { id: number; direction: string; channel: string; who: string; subject: string; body: string; threadId: number | null }
const items = async () => (await t.as('admin@example.com', 'GET', '/api/test-centre')).json() as Item[]
beforeAll(async () => {
  t = await setup('testcentre', { messaging: 'test' })
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'private', 'messages'])
  await t.person('helper@example.com', 'leader', ['basic'])
  await t.person('mum@example.com', 'parent', [])
  const kim = (await t.db.insertInto('member').values({ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'mum@example.com' }).execute()
  expect((await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'all', phone: '905-555-0142' })).statusCode).toBe(200)
})
afterAll(async () => t?.close())

describe('the test centre', () => {
  it('is for administrators, and absent when messaging is not in test mode', async () => {
    expect((await t.as('helper@example.com', 'GET', '/api/test-centre')).statusCode).toBe(403)
    const off = await setup('testcentre_off')
    await off.person('admin@example.com', 'leader', ['administer'])
    expect((await off.as('admin@example.com', 'GET', '/api/test-centre')).statusCode).toBe(404)
    await off.close()
  })
  it('shows each email and text a message would send, in full', async () => {
    const sent = await t.as('admin@example.com', 'POST', '/api/messages', { audience: { kind: 'everyone' }, subject: 'Camp', body: 'Bring boots.', smsText: 'Camp: bring boots', urgent: false })
    expect(sent.statusCode).toBe(201)
    const list = await items()
    expect(list.map((i) => `${i.channel} ${i.who}`).sort()).toEqual(['email mum@example.com', 'sms 905-555-0142'])
    expect(list.find((i) => i.channel === 'email')).toMatchObject({ subject: 'Camp', body: expect.stringContaining('Bring boots.\n\n—\n') })
    expect((await t.as('admin@example.com', 'GET', `/api/messages/${sent.json().id}`)).json().deliveries.every((d: { status: string }) => d.status === 'test')).toBe(true)
  })
  it('turns a made-up email reply into a conversation, and tells the team', async () => {
    const email = (await items()).find((i) => i.channel === 'email' && i.direction === 'out')!
    const r = (await t.as('admin@example.com', 'POST', `/api/test-centre/${email.id}/reply`, { body: 'Can Kim get a ride?' })).json()
    expect(r.threadId).toBeGreaterThan(0)
    const thread = (await t.as('admin@example.com', 'GET', `/api/threads/${r.threadId}`)).json()
    expect([thread.subject, thread.status, thread.messages[0].body]).toEqual(['Re: Camp', 'waiting', 'Can Kim get a ride?'])
    // The team answers in the tracker: the family is emailed; a made-up reply to that lands in the same conversation.
    await t.as('admin@example.com', 'POST', `/api/threads/${r.threadId}/replies`, { body: 'Yes.' })
    const notice = (await items()).find((i) => i.subject === 'Re: Re: Camp' || (i.threadId === r.threadId && i.direction === 'out' && i.who === 'mum@example.com'))!
    expect(notice.body).toContain('Yes.')
    await t.as('admin@example.com', 'POST', `/api/test-centre/${notice.id}/reply`, { body: 'Thanks!' })
    expect((await t.as('admin@example.com', 'GET', `/api/threads/${r.threadId}`)).json()).toMatchObject({ status: 'waiting', count: 3 })
  })
  it('ends texts when someone answers STOP', async () => {
    const text = (await items()).find((i) => i.channel === 'sms' && i.direction === 'out')!
    expect((await t.as('admin@example.com', 'POST', `/api/test-centre/${text.id}/reply`, { body: ' stop ' })).json().did).toContain('off')
    expect((await t.as('mum@example.com', 'GET', '/api/contact')).json().sms).toBe('none')
  })
})
