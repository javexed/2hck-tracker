// Phone notifications, quiet hours and the daily digest.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setup } from './helpers.js'
import { drain } from '../src/sender.js'
import { pushDue, type PushSend } from '../src/push.js'

let t: Awaited<ReturnType<typeof setup>>
const calls: { url: string; body: string }[] = []
const fake = (async (url: string | URL | Request, init?: RequestInit) => {
  const body = init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? '')
  calls.push({ url: String(url), body })
  if (String(url).includes('twilio.com') && String(url).endsWith('Messages.json')) return new Response(JSON.stringify({ sid: 'SM123' }), { status: 201 })
  if (String(url).includes('twilio.com')) return new Response(JSON.stringify({ friendly_name: 'Troop', status: 'active', type: 'Full' }), { status: 200 })
  if (String(url).endsWith('/scopes')) return new Response(JSON.stringify({ scopes: ['mail.send'] }), { status: 200 })
  return new Response(null, { status: 202, headers: { 'x-message-id': 'sg-1' } })
}) as typeof fetch
const pushed: { endpoint: string; note: { title: string; body: string; url: string } }[] = []
let gone = false
const pushSend: PushSend = async (sub, payload) => {
  if (gone) throw Object.assign(new Error('gone'), { statusCode: 410 })
  pushed.push({ endpoint: sub.endpoint, note: JSON.parse(payload) })
}
const message = { subject: 'Camp', body: 'Bring boots.', smsText: 'Camp: bring boots', urgent: false, audience: { kind: 'members', memberIds: [] as number[] } }
const texts = () => calls.filter((c) => c.url.endsWith('Messages.json')).length
const mails = () => calls.filter((c) => c.url.includes('sendgrid.com') && c.url.endsWith('/mail/send'))
const settle = async () => { await t.app.sending; await drain(t.db, t.seal, fake); await pushDue(t.db, t.seal, 'https://tracker.example.org', pushSend) }
const at = (iso: string) => vi.setSystemTime(new Date(iso))

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  at('2026-06-10T16:00:00Z') // noon in Toronto
  t = await setup('push', { fetch: fake, pushSend })
  await t.person('it@example.com', 'leader', ['it'])
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'messages'])
  await t.person('mum@example.com', 'parent')
  const m = await t.db.insertInto('member').values({ first_name: 'Ana', last_name: 'A', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()
  message.audience.memberIds = [m.id]
  await t.db.insertInto('member_viewer').values({ member_id: m.id, email: 'mum@example.com' }).execute()
  await t.db.updateTable('sending_plan').set({ email_audience: 'everyone', sms_audience: 'everyone' }).execute()
  expect((await t.as('it@example.com', 'PUT', '/api/it/sending/twilio', { accountSid: 'AC' + '0'.repeat(32), apiKeySid: '', secret: 'tw-secret', from: '905 555 0100', enabled: true })).statusCode).toBe(200)
  expect((await t.as('it@example.com', 'PUT', '/api/it/sending/sendgrid', { secret: 'sg-secret', fromEmail: 'troop@example.org', fromName: 'The Troop', replyTo: 'team@example.org', enabled: true })).statusCode).toBe(200)
})
afterAll(async () => { vi.useRealTimers(); await t?.close() })

describe('how to reach me', () => {
  it('starts with quiet hours on and no digest', async () => {
    expect((await t.as('mum@example.com', 'GET', '/api/contact')).json()).toMatchObject({ quiet: true, digest: false })
    expect((await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'all', phone: '905 555 0123' })).json()).toMatchObject({ quiet: true, digest: false })
  })
  it('keeps a device for notifications, its keys sealed', async () => {
    const s = (await t.as('mum@example.com', 'GET', '/api/push')).json()
    expect(s.key.length).toBeGreaterThan(40)
    expect(s.devices).toBe(0)
    expect((await t.as('mum@example.com', 'POST', '/api/push/test')).statusCode).toBe(400)
    expect((await t.as('mum@example.com', 'POST', '/api/push', { endpoint: 'http://push.example/1', keys: { p256dh: 'p', auth: 'a' } })).statusCode).toBe(400)
    expect((await t.as('mum@example.com', 'POST', '/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/1', keys: { p256dh: 'pppp', auth: 'aaaa' }, device: 'Phone' })).json().devices).toBe(1)
    expect((await t.as('mum@example.com', 'POST', '/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/1', keys: { p256dh: 'pppp', auth: 'aaaa' } })).json().devices).toBe(1)
    expect((await t.db.selectFrom('push_subscription').select('keys').executeTakeFirstOrThrow()).keys.toString('utf8')).not.toContain('pppp')
    expect((await t.as('mum@example.com', 'POST', '/api/push/test')).statusCode).toBe(200)
    await settle()
    expect(pushed.map((p) => p.note.title)).toEqual(['Notifications are working'])
  })
})

describe('a message by day', () => {
  it('goes at once by email and text, with a notification that says little', async () => {
    const before = { texts: texts(), mails: mails().length }
    pushed.length = 0
    expect((await t.as('admin@example.com', 'POST', '/api/messages', message)).statusCode).toBe(201)
    await settle()
    expect(texts() - before.texts).toBe(1)
    expect(mails().length - before.mails).toBe(1)
    expect(pushed).toEqual([{ endpoint: 'https://fcm.googleapis.com/fcm/send/1', note: { title: 'Camp', body: expect.stringContaining('Bring boots.'), url: '/' } }])
  })
})

describe('the daily digest', () => {
  it('holds the day\'s emails for five o\'clock and sends them as one; urgent ones do not wait', async () => {
    expect((await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'all', phone: '905 555 0123', digest: true })).json().digest).toBe(true)
    const before = mails().length
    const ids: number[] = []
    for (const subject of ['Camp fees', 'Camp kit list']) ids.push((await t.as('admin@example.com', 'POST', '/api/messages', { ...message, subject })).json().id)
    await settle()
    expect(mails().length).toBe(before)
    const waiting = await t.db.selectFrom('wire').select(['not_before', 'digest']).where('channel', '=', 'email').where('status', '=', 'queued').execute()
    expect(waiting.map((w) => [w.not_before?.toISOString(), w.digest])).toEqual([['2026-06-10T21:00:00.000Z', true], ['2026-06-10T21:00:00.000Z', true]])
    await t.as('admin@example.com', 'POST', '/api/messages', { ...message, subject: 'Storm', urgent: true })
    await settle()
    expect(mails().length).toBe(before + 1)
    at('2026-06-10T21:05:00Z')
    await settle()
    expect(mails().length).toBe(before + 2)
    const sent = mails().at(-1)!.body
    expect(sent).toContain('Today from your Scouters: 2 messages')
    expect(sent).toContain('Camp fees')
    expect(sent).toContain('Camp kit list')
    for (const id of ids) expect(await t.db.selectFrom('message_delivery').select('status').where('message_id', '=', id).where('channel', '=', 'email').execute()).toEqual([{ status: 'sent' }])
    await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'all', phone: '905 555 0123', digest: false })
  })
})

describe('quiet hours', () => {
  it('hold texts and notifications sent late until seven, but not email, and not urgent ones', async () => {
    at('2026-06-11T02:30:00Z') // half past ten at night
    const before = { texts: texts(), mails: mails().length }
    pushed.length = 0
    await t.as('admin@example.com', 'POST', '/api/messages', { ...message, subject: 'Late note' })
    await settle()
    expect(texts()).toBe(before.texts)
    expect(mails().length).toBe(before.mails + 1)
    expect(pushed).toEqual([])
    await t.as('admin@example.com', 'POST', '/api/messages', { ...message, subject: 'Road closed', urgent: true })
    await settle()
    expect(texts()).toBe(before.texts + 1)
    expect(pushed.map((p) => p.note.title)).toEqual(['URGENT: Road closed'])
    at('2026-06-11T11:01:00Z') // just after seven
    await settle()
    expect(texts()).toBe(before.texts + 2)
    expect(pushed.map((p) => p.note.title)).toEqual(['URGENT: Road closed', 'Late note'])
  })
  it('can be switched off', async () => {
    at('2026-06-12T02:30:00Z')
    await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'all', phone: '905 555 0123', quiet: false })
    const before = texts()
    pushed.length = 0
    await t.as('admin@example.com', 'POST', '/api/messages', { ...message, subject: 'Night owl' })
    await settle()
    expect(texts()).toBe(before + 1)
    expect(pushed).toHaveLength(1)
  })
})

describe('a device that is gone', () => {
  it('is forgotten when the push service says so', async () => {
    gone = true
    await t.as('mum@example.com', 'POST', '/api/push/test')
    await settle()
    expect((await t.as('mum@example.com', 'GET', '/api/push')).json().devices).toBe(0)
  })
})
