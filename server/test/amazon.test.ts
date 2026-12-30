// Amazon as the sender: IT chooses it per channel; requests are signed; the secret never comes back.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { sign } from '../src/amazon.js'

let t: Awaited<ReturnType<typeof setup>>
const calls: { url: string; headers: Record<string, string>; body: string }[] = []
const fake = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url)
  calls.push({ url: u, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? '') })
  if (u.endsWith('/v2/email/account')) return new Response(JSON.stringify({ SendingEnabled: true, ProductionAccessEnabled: false }), { status: 200 })
  if (u.includes('email.')) return new Response(JSON.stringify({ MessageId: 'ses-1' }), { status: 200 })
  if (u.includes('sms-voice.')) return new Response(JSON.stringify((init?.headers as Record<string, string>)['x-amz-target']?.endsWith('DescribeAccountAttributes') ? { AccountAttributes: [{ Name: 'ACCOUNT_TIER', Value: 'SANDBOX' }] } : { MessageId: 'aws-sms-1' }), { status: 200 })
  if (u.endsWith('Messages.json')) return new Response(JSON.stringify({ sid: 'SM1' }), { status: 201 })
  return new Response(null, { status: 202, headers: { 'x-message-id': 'sg-1' } })
}) as typeof fetch
const amazon = { accessKeyId: 'TESTKEY0TESTKEY0TEST', secret: 'aws-secret', region: 'ca-central-1', fromEmail: 'Troop@Example.org', fromName: 'The Troop', replyTo: '', smsFrom: '905 555 0100', useEmail: true, useSms: false, enabled: true }
const message = { subject: 'Camp', body: 'Bring boots.', smsText: 'Camp: bring boots', urgent: false, audience: { kind: 'members', memberIds: [] as number[] } }

beforeAll(async () => {
  t = await setup('amazon', { fetch: fake })
  await t.person('it@example.com', 'leader', ['it'])
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'messages'])
  await t.person('mum@example.com', 'parent')
  const m = await t.db.insertInto('member').values({ first_name: 'Ana', last_name: 'A', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()
  message.audience.memberIds = [m.id]
  await t.db.insertInto('member_viewer').values({ member_id: m.id, email: 'mum@example.com' }).execute()
  await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'all', phone: '905 555 0123', quiet: false })
  await t.db.updateTable('sending_plan').set({ email_audience: 'everyone', sms_audience: 'everyone' }).execute()
  await t.as('it@example.com', 'PUT', '/api/it/sending/twilio', { accountSid: 'AC' + '0'.repeat(32), apiKeySid: '', secret: 'tw', from: '905 555 0111', enabled: true })
  await t.as('it@example.com', 'PUT', '/api/it/sending/sendgrid', { secret: 'sg', fromEmail: 'sg@example.org', fromName: '', replyTo: '', enabled: true })
})
afterAll(async () => t?.close())

describe('Amazon', () => {
  it('signs a request the way Amazon expects', () => {
    const h = sign({ accessKeyId: 'AKID', secret: 'k', region: 'ca-central-1' }, 'ses', 'POST', 'email.ca-central-1.amazonaws.com', '/v2/email/outbound-emails', { 'Content-Type': 'application/json' }, '{}', new Date('2027-01-02T03:04:05Z'))
    expect(h['x-amz-date']).toBe('20270102T030405Z')
    expect(h.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID\/20270102\/ca-central-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/)
  })
  it('is set up by IT only, checks what it is given, and never gives the secret back', async () => {
    expect((await t.as('admin@example.com', 'PUT', '/api/it/sending/amazon', amazon)).statusCode).toBe(403)
    expect((await t.as('it@example.com', 'PUT', '/api/it/sending/amazon', { ...amazon, region: 'canada' })).statusCode).toBe(400)
    expect((await t.as('it@example.com', 'PUT', '/api/it/sending/amazon', { ...amazon, useSms: true, smsFrom: '' })).statusCode).toBe(400)
    const before = (await t.as('it@example.com', 'GET', '/api/it/sending')).json()
    expect(before.via).toEqual({ email: 'sendgrid', sms: 'twilio' })
    const saved = await t.as('it@example.com', 'PUT', '/api/it/sending/amazon', amazon)
    expect(saved.body).not.toContain('aws-secret')
    expect(saved.json().amazon).toMatchObject({ accessKeyId: 'TESTKEY0TESTKEY0TEST', region: 'ca-central-1', fromEmail: 'troop@example.org', smsFrom: '+19055550100', useEmail: true, useSms: false, hasSecret: true })
    expect(saved.json().via).toEqual({ email: 'amazon', sms: 'twilio' })
    expect((await t.as('it@example.com', 'POST', '/api/it/sending/check/amazon')).json()).toMatchObject({ ok: true, detail: expect.stringContaining('sandbox') })
  })
  it('sends email through Amazon and texts through Twilio when that is the choice, then both through Amazon', async () => {
    calls.length = 0
    const r = await t.as('admin@example.com', 'POST', '/api/messages', message)
    await t.app.sending
    const mail = calls.find((c) => c.url === 'https://email.ca-central-1.amazonaws.com/v2/email/outbound-emails')!
    expect(JSON.parse(mail.body)).toMatchObject({ FromEmailAddress: '"The Troop" <troop@example.org>', Destination: { ToAddresses: ['mum@example.com'] }, Content: { Simple: { Subject: { Data: 'Camp' } } } })
    expect(mail.headers.authorization).toContain('Credential=TESTKEY0TESTKEY0TEST/')
    expect(mail.headers.authorization).toContain('/ca-central-1/ses/aws4_request')
    expect(calls.some((c) => c.url.includes('twilio.com'))).toBe(true)
    expect(calls.some((c) => c.url.includes('sendgrid'))).toBe(false)
    expect(await t.db.selectFrom('wire').select(['channel', 'status', 'provider_id']).where('message_id', '=', r.json().id).orderBy('channel').execute()).toEqual([{ channel: 'email', status: 'sent', provider_id: 'ses-1' }, { channel: 'sms', status: 'sent', provider_id: 'SM1' }])

    await t.as('it@example.com', 'PUT', '/api/it/sending/amazon', { ...amazon, secret: '', useSms: true })
    calls.length = 0
    await t.as('admin@example.com', 'POST', '/api/messages', message)
    await t.app.sending
    const text = calls.find((c) => c.url === 'https://sms-voice.ca-central-1.amazonaws.com/')!
    expect(text.headers['x-amz-target']).toBe('PinpointSMSVoiceV2.SendTextMessage')
    expect(JSON.parse(text.body)).toEqual({ DestinationPhoneNumber: '+19055550123', OriginationIdentity: '+19055550100', MessageBody: expect.stringContaining('Camp: bring boots'), MessageType: 'TRANSACTIONAL' })
    expect(calls.some((c) => c.url.includes('twilio.com'))).toBe(false)
  })
  it('goes back to Twilio and SendGrid when Amazon is switched off', async () => {
    const off = await t.as('it@example.com', 'PUT', '/api/it/sending/amazon', { ...amazon, secret: '', useSms: true, enabled: false })
    expect(off.json().via).toEqual({ email: 'sendgrid', sms: 'twilio' })
  })
})
