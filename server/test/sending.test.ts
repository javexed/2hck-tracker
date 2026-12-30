// Real sending: set up by IT only, secrets never read back, held until switched on, and what the providers are asked.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const calls: { url: string; auth: string; body: string }[] = []
let fail = false
const fake = (async (url: string | URL | Request, init?: RequestInit) => {
  const body = init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? '')
  calls.push({ url: String(url), auth: String((init?.headers as Record<string, string>)?.authorization ?? ''), body })
  if (fail) return new Response(JSON.stringify({ message: 'The number is not a mobile number', code: 21614, errors: [{ message: 'bad address' }] }), { status: 400 })
  if (String(url).includes('twilio.com') && String(url).endsWith('Messages.json')) return new Response(JSON.stringify({ sid: 'SM123' }), { status: 201 })
  if (String(url).includes('twilio.com')) return new Response(JSON.stringify({ friendly_name: 'Troop', status: 'active', type: 'Full' }), { status: 200 })
  if (String(url).endsWith('/scopes')) return new Response(JSON.stringify({ scopes: ['mail.send'] }), { status: 200 })
  return new Response(null, { status: 202, headers: { 'x-message-id': 'sg-1' } })
}) as typeof fetch
const SID = 'AC' + '0'.repeat(32)
const twilio = { accountSid: SID, apiKeySid: '', secret: 'tw-secret', from: '905 555 0100', enabled: false }
const sendgrid = { secret: 'sg-secret', fromEmail: 'Troop@Example.org', fromName: 'The Troop', replyTo: 'team@example.org', enabled: false }
const message = { subject: 'Camp', body: 'Bring boots.', smsText: 'Camp: bring boots', urgent: false, audience: { kind: 'members', memberIds: [] as number[] } }

beforeAll(async () => {
  t = await setup('sending', { fetch: fake, viewAs: true })
  await t.person('it@example.com', 'leader', ['it'])
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'messages'])
  await t.person('mum@example.com', 'parent')
  const m = await t.db.insertInto('member').values({ first_name: 'Ana', last_name: 'A', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()
  message.audience.memberIds = [m.id]
  await t.db.insertInto('member_viewer').values({ member_id: m.id, email: 'mum@example.com' }).execute()
  // Texts wait for the morning by default; these tests are not about that, and must pass at any hour.
  await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'all', phone: '905 555 0123', quiet: false })
  await t.db.updateTable('sending_plan').set({ email_audience: 'everyone', sms_audience: 'everyone' }).execute()
})
afterAll(async () => t?.close())
const deliveries = async (id: number) => (await t.db.selectFrom('message_delivery').select(['channel', 'status', 'detail']).where('message_id', '=', id).orderBy('channel').execute())

describe('IT sets up sending', () => {
  it('is for people with "it" only, as themselves', async () => {
    expect((await t.as('admin@example.com', 'GET', '/api/it/sending')).statusCode).toBe(403)
    expect((await t.as('admin@example.com', 'PUT', '/api/it/sending/twilio', twilio)).statusCode).toBe(403)
    expect((await t.as('mum@example.com', 'POST', '/api/it/sending/try', { channel: 'email', to: 'a@example.com' })).statusCode).toBe(403)
    const empty = (await t.as('it@example.com', 'GET', '/api/it/sending')).json()
    expect(empty.twilio).toMatchObject({ accountSid: '', hasSecret: false, enabled: false })
  })
  it('holds messages until a provider is switched on', async () => {
    const r = await t.as('admin@example.com', 'POST', '/api/messages', message)
    expect(r.statusCode).toBe(201)
    expect((await deliveries(r.json().id)).map((d) => d.status)).toEqual(['held', 'held'])
    expect(calls).toEqual([])
    expect((await t.as('admin@example.com', 'GET', '/api/messaging')).json()).toEqual({ sending: false, test: false, email: false, sms: false, pilot: false })
  })
  it('checks what is typed, seals the secret and never gives it back', async () => {
    expect((await t.as('it@example.com', 'PUT', '/api/it/sending/twilio', { ...twilio, accountSid: 'nope' })).statusCode).toBe(400)
    expect((await t.as('it@example.com', 'PUT', '/api/it/sending/twilio', { ...twilio, from: '12' })).statusCode).toBe(400)
    expect((await t.as('it@example.com', 'PUT', '/api/it/sending/twilio', { ...twilio, secret: '', enabled: true })).statusCode).toBe(400)
    const saved = await t.as('it@example.com', 'PUT', '/api/it/sending/twilio', twilio)
    expect(saved.json().twilio).toMatchObject({ accountSid: SID, from: '+19055550100', hasSecret: true, enabled: false, updatedBy: 'it' })
    expect(saved.body).not.toContain('tw-secret')
    const row = await t.db.selectFrom('sending_setting').selectAll().where('provider', '=', 'twilio').executeTakeFirstOrThrow()
    expect(row.secret!.toString('utf8')).not.toContain('tw-secret')
    expect(t.seal.open(row.secret!)).toBe('tw-secret')
    const mail = await t.as('it@example.com', 'PUT', '/api/it/sending/sendgrid', sendgrid)
    expect(mail.json().sendgrid).toMatchObject({ fromEmail: 'troop@example.org', hasSecret: true })
    expect(mail.body).not.toContain('sg-secret')
    // An empty secret keeps the saved one.
    await t.as('it@example.com', 'PUT', '/api/it/sending/twilio', { ...twilio, secret: '' })
    expect((await t.as('it@example.com', 'GET', '/api/it/sending')).json().twilio.hasSecret).toBe(true)
  })
  it('asks the providers whether the details work, and sends one test', async () => {
    expect((await t.as('it@example.com', 'POST', '/api/it/sending/check/twilio')).json()).toMatchObject({ ok: true })
    expect((await t.as('it@example.com', 'POST', '/api/it/sending/check/sendgrid')).json()).toMatchObject({ ok: true })
    expect(calls.at(-2)!.auth).toBe(`Basic ${Buffer.from(`${SID}:tw-secret`).toString('base64')}`)
    expect(calls.at(-1)!.auth).toBe('Bearer sg-secret')
    expect((await t.as('it@example.com', 'POST', '/api/it/sending/try', { channel: 'sms', to: 'hello' })).statusCode).toBe(400)
    expect((await t.as('it@example.com', 'POST', '/api/it/sending/try', { channel: 'sms', to: '905-555-0199' })).json().ok).toBe(true)
    expect(calls.at(-1)!.body).toContain('To=%2B19055550199')
    expect(calls.at(-1)!.body).toContain('From=%2B19055550100')
    expect((await t.as('it@example.com', 'POST', '/api/it/sending/try', { channel: 'email', to: 'me@example.com' })).json().ok).toBe(true)
    expect(JSON.parse(calls.at(-1)!.body)).toMatchObject({ from: { email: 'troop@example.org', name: 'The Troop' }, reply_to: { email: 'team@example.org' }, personalizations: [{ to: [{ email: 'me@example.com' }] }] })
  })
  it('sends for real once switched on, and records what happened', async () => {
    await t.as('it@example.com', 'PUT', '/api/it/sending/twilio', { ...twilio, secret: '', enabled: true })
    await t.as('it@example.com', 'PUT', '/api/it/sending/sendgrid', { ...sendgrid, secret: '', enabled: true })
    expect((await t.as('admin@example.com', 'GET', '/api/messaging')).json()).toEqual({ sending: true, test: false, email: true, sms: true, pilot: false })
    calls.length = 0
    const r = await t.as('admin@example.com', 'POST', '/api/messages', message)
    await t.app.sending
    expect((await deliveries(r.json().id)).map((d) => d.status)).toEqual(['email', 'sms'].map(() => 'sent'))
    expect(calls).toHaveLength(2)
    const mail = JSON.parse(calls.find((c) => c.url.includes('sendgrid'))!.body)
    expect(mail.subject).toBe('Camp')
    expect(mail.content[0].value).toContain('Bring boots.')
    expect(mail.tracking_settings.click_tracking.enable).toBe(false)
    expect(calls.find((c) => c.url.includes('twilio'))!.body).toContain('To=%2B19055550123')
    const wire = await t.db.selectFrom('wire').select(['channel', 'status', 'provider_id']).where('message_id', '=', r.json().id).orderBy('channel').execute()
    expect(wire).toEqual([{ channel: 'email', status: 'sent', provider_id: 'sg-1' }, { channel: 'sms', status: 'sent', provider_id: 'SM123' }])
  })
  it('shows a refusal by the provider, and can try again', async () => {
    fail = true
    const r = await t.as('admin@example.com', 'POST', '/api/messages', message)
    await t.app.sending
    const d = await deliveries(r.json().id)
    expect(d.map((x) => x.status)).toEqual(['failed', 'failed'])
    expect(d[1]!.detail).toContain('not a mobile number')
    const seen = (await t.as('it@example.com', 'GET', '/api/it/sending')).json()
    expect(seen.failures).toHaveLength(2)
    expect(seen.failures[0].to).toBe('m•••@example.com')
    fail = false
    expect((await t.as('it@example.com', 'POST', '/api/it/sending/retry')).json().waiting).toBe(2)
    const again = await t.as('admin@example.com', 'POST', '/api/messages', message)
    await t.app.sending
    expect((await deliveries(r.json().id)).map((x) => x.status)).toEqual(['sent', 'sent'])
    expect((await deliveries(again.json().id)).map((x) => x.status)).toEqual(['sent', 'sent'])
  })
  it('emails the family when the team answers a conversation', async () => {
    calls.length = 0
    const thread = await t.as('mum@example.com', 'POST', '/api/threads', { subject: 'Boots', body: 'Which boots?', memberId: message.audience.memberIds[0] })
    expect(thread.statusCode).toBeLessThan(300)
    await t.as('admin@example.com', 'POST', `/api/threads/${thread.json().id}/replies`, { body: 'Any waterproof ones.' })
    await t.app.sending
    const sent = calls.filter((c) => c.url.includes('sendgrid')).map((c) => JSON.parse(c.body))
    expect(sent.some((m) => m.personalizations[0].to[0].email === 'mum@example.com' && m.subject === 'Re: Boots')).toBe(true)
  })
})

describe('the pilot list', () => {
  const page = (more: object = {}) => ({
    provider: 'twilio', amazon: { accessKeyId: '', secret: '', region: '', smsFrom: '' }, twilio: { accountSid: SID, apiKeySid: '', secret: '', from: '905 555 0100' }, sendgridSecret: '',
    email: { audience: 'pilot', fromEmail: 'troop@example.org', fromName: 'The Troop', replyTo: '', pilot: [] as string[] }, sms: { audience: 'pilot', pilot: [] as string[] }, ...more,
  })
  it('holds everyone who is not on it, and lets them go when they are added', async () => {
    fail = false
    expect((await t.as('admin@example.com', 'PUT', '/api/it/sending', page())).statusCode).toBe(403)
    expect((await t.as('it@example.com', 'PUT', '/api/it/sending', page({ email: { ...page().email, pilot: ['nope'] } }))).statusCode).toBe(400)
    const saved = (await t.as('it@example.com', 'PUT', '/api/it/sending', page())).json()
    expect(saved).toMatchObject({ provider: 'twilio', email: { audience: 'pilot', pilot: [] }, sms: { audience: 'pilot', pilot: [] }, via: { email: 'sendgrid', sms: 'twilio' } })
    expect((await t.as('admin@example.com', 'GET', '/api/messaging')).json().pilot).toBe(true)
    calls.length = 0
    const r = await t.as('admin@example.com', 'POST', '/api/messages', message)
    await t.app.sending
    expect(calls).toHaveLength(0)
    expect((await deliveries(r.json().id)).map((d) => [d.status, d.detail])).toEqual([['held', 'Not sent: not on the pilot list.'], ['held', 'Not sent: not on the pilot list.']])
    expect((await t.as('it@example.com', 'GET', '/api/it/sending')).json().held).toBeGreaterThanOrEqual(2)

    const on = (await t.as('it@example.com', 'PUT', '/api/it/sending', page({ email: { ...page().email, pilot: ['Mum@Example.com'] }, sms: { audience: 'pilot', pilot: ['(905) 555-0123'] } }))).json()
    expect(on.email.pilot).toEqual(['mum@example.com'])
    expect(on.sms.pilot).toEqual(['905-555-0123'])
    expect(JSON.stringify(await t.db.selectFrom('sending_plan').select('sms_pilot').executeTakeFirst())).not.toContain('9055550123')
    await t.as('it@example.com', 'POST', '/api/it/sending/release')
    await t.app.sending
    expect((await deliveries(r.json().id)).map((d) => d.status)).toEqual(['sent', 'sent'])
  })
  it('switched off, nothing goes whatever is set up; a channel cannot be switched on half set up', async () => {
    await t.as('it@example.com', 'PUT', '/api/it/sending', page({ email: { ...page().email, audience: 'off' }, sms: { audience: 'off', pilot: [] } }))
    expect((await t.as('admin@example.com', 'GET', '/api/messaging')).json()).toMatchObject({ sending: false, email: false, sms: false })
    expect((await t.as('it@example.com', 'PUT', '/api/it/sending', page({ provider: 'amazon' }))).statusCode).toBe(400)
  })
})
