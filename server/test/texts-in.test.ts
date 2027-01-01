// Replies by text: YES/NO/MAYBE answers the question last asked, one member at a time; STOP ends texts; the rest goes to the inbox.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'kysely'
import { setup } from './helpers.js'
import { answerIn, listenOnce } from '../src/incoming.js'

let t: Awaited<ReturnType<typeof setup>>
const sent: string[] = []
let waiting: { from: string; body: string; id: string }[] = []
const taken: string[] = []
const fake = (async (url: string | URL | Request, init?: RequestInit) => {
  const target = String((init?.headers as Record<string, string>)?.['x-amz-target'] ?? '')
  const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, string>
  if (target.endsWith('SendTextMessage')) { sent.push(body.MessageBody!); return new Response(JSON.stringify({ MessageId: `m${sent.length}` }), { status: 200 }) }
  if (target === 'AmazonSQS.ReceiveMessage') {
    const now = waiting; waiting = []
    return new Response(JSON.stringify({ Messages: now.map((w) => ({ MessageId: w.id, ReceiptHandle: `h-${w.id}`, Body: JSON.stringify({ originationNumber: w.from, messageBody: w.body, inboundMessageId: w.id }) })) }), { status: 200 })
  }
  if (target === 'AmazonSQS.DeleteMessage') { taken.push(body.ReceiptHandle!); return new Response('{}', { status: 200 }) }
  return new Response(JSON.stringify({ MessageId: 'e1' }), { status: 200 })
}) as typeof fetch
const MUM = '+19055550123'
let ana = 0, ben = 0, camp = 0
const arrive = async (body: string, from = MUM) => { waiting.push({ from, body, id: `in-${Math.random().toString(36).slice(2)}` }); return listenOnce(t.db, t.seal, 'off', fake, 0) }
const answers = async () => Object.fromEntries((await t.db.selectFrom('event_signup').select(['member_id', 'answer']).where('event_id', '=', camp).execute()).map((r) => [r.member_id, r.answer]))

beforeAll(async () => {
  t = await setup('textsin', { fetch: fake })
  await t.person('it@example.com', 'leader', ['it'])
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'messages'])
  await t.person('mum@example.com', 'parent')
  const add = async (first: string) => (await t.db.insertInto('member').values({ first_name: first, last_name: 'A', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()).id
  ana = await add('Ana'); ben = await add('Ben')
  await t.db.insertInto('member_viewer').values([{ member_id: ana, email: 'mum@example.com' }, { member_id: ben, email: 'mum@example.com' }]).execute()
  // Texts wait for the morning by default; these tests are not about that, and must pass at any hour.
  await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'all', phone: '905 555 0123', quiet: false })
  camp = (await t.db.insertInto('event').values({ title: 'Winter Camp', starts_at: new Date(Date.now() + 14 * 86400_000), signups_open: true }).returning('id').executeTakeFirstOrThrow()).id
  const saved = await t.as('it@example.com', 'PUT', '/api/it/sending', {
    provider: 'amazon', amazon: { accessKeyId: 'TESTKEY0TESTKEY0TEST', secret: 'shh', region: 'ca-central-1', smsFrom: '905 555 0100', smsIn: 'https://sqs.ca-central-1.amazonaws.com/123456789012/texts-in' },
    twilio: { accountSid: '', apiKeySid: '', secret: '', from: '' }, sendgridSecret: '',
    email: { audience: 'off', fromEmail: '', fromName: '', replyTo: '', pilot: [] }, sms: { audience: 'everyone', pilot: [] },
  })
  expect(saved.statusCode).toBe(200)
  expect(saved.json().amazon.smsIn).toContain('texts-in')
})
afterAll(async () => t?.close())

describe('replies by text', () => {
  it('reads an answer at the start of a reply', () => {
    expect(answerIn(' Yes!')).toEqual({ answer: 'yes', rest: '' })
    expect(answerIn('no, he has hockey that day')).toEqual({ answer: 'no', rest: 'he has hockey that day' })
    expect(answerIn('Maybe')?.answer).toBe('maybe')
    expect(answerIn('Yesterday was fun')).toBeNull()
    expect(answerIn('Can we carpool?')).toBeNull()
  })
  it('refuses a queue address that is not an Amazon queue', async () => {
    const r = await t.as('it@example.com', 'PUT', '/api/it/sending', {
      provider: 'amazon', amazon: { accessKeyId: 'TESTKEY0TESTKEY0TEST', secret: '', region: 'ca-central-1', smsFrom: '905 555 0100', smsIn: 'https://example.com/q' },
      twilio: { accountSid: '', apiKeySid: '', secret: '', from: '' }, sendgridSecret: '',
      email: { audience: 'off', fromEmail: '', fromName: '', replyTo: '', pilot: [] }, sms: { audience: 'everyone', pilot: [] },
    })
    expect(r.statusCode).toBe(400)
  })
  it('asks about one member at a time, and records each answer', async () => {
    const r = await t.as('admin@example.com', 'POST', '/api/messages', { subject: 'Camp', body: 'Sign up.', smsText: 'Winter Camp sign-up is open.', urgent: false, inviteEventId: camp, audience: { kind: 'members', memberIds: [ana, ben] } })
    expect(r.statusCode).toBe(201)
    await t.app.sending
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatch(/^Winter Camp sign-up is open\.\n\nIs Ana coming to Winter Camp \(.+\)\? Reply YES, NO or MAYBE\.$/)

    expect(await arrive('Yes')).toBe(1)
    expect(await answers()).toEqual({ [ana]: 'yes' })
    expect(sent[1]).toMatch(/^Got it: Ana is going to Winter Camp\. Is Ben coming to Winter Camp \(.+\)\? Reply YES, NO or MAYBE\.$/)

    await arrive('No.')
    expect(await answers()).toEqual({ [ana]: 'yes', [ben]: 'no' })
    expect(sent[2]).toBe('Got it: Ben is not going to Winter Camp.')
    expect(taken).toHaveLength(2)
    const by = await t.db.selectFrom('event_signup').select('recorded_by').where('member_id', '=', ben).executeTakeFirstOrThrow()
    expect(by.recorded_by).toBe('mum (by text)')
  })
  it('takes a text once, even when it is delivered twice', async () => {
    await t.db.updateTable('sms_ask').set({ state: 'asked' }).where('member_id', '=', ben).execute()
    waiting.push({ from: MUM, body: 'yes', id: 'same' }); await listenOnce(t.db, t.seal, 'off', fake, 0)
    await t.db.updateTable('sms_ask').set({ state: 'asked' }).where('member_id', '=', ben).execute()
    waiting.push({ from: MUM, body: 'no', id: 'same' }); await listenOnce(t.db, t.seal, 'off', fake, 0)
    expect((await answers())[ben]).toBe('yes')
    await t.db.updateTable('sms_ask').set({ state: 'answered' }).where('member_id', '=', ben).execute()
  })
  it('puts anything else in the team inbox, from whoever sent it', async () => {
    const before = sent.length
    await arrive('Can we carpool?')
    await arrive('yes') // nothing is being asked: a message like any other
    await arrive('Hello?', '+14165550199')
    const threads = await t.db.selectFrom('thread').select(['id', 'subject', 'started_by_name', 'status']).orderBy('id').execute()
    expect(threads.map((x) => [x.subject, x.started_by_name, x.status])).toEqual([['Text message', 'mum', 'waiting'], ['Text message', 'Unknown number ending 0199', 'waiting']])
    const lines = await t.db.selectFrom('thread_message').select(['body', 'from_team']).where('thread_id', '=', threads[0]!.id).orderBy('id').execute()
    expect(lines.map((l) => l.body)).toEqual(['Can we carpool?', 'yes'])
    expect(sent.length).toBe(before)
    expect((await t.as('admin@example.com', 'GET', '/api/threads')).json()).toHaveLength(2)
  })
  it('records an answer and passes on what else was said', async () => {
    await t.db.updateTable('sms_ask').set({ state: 'asked', asked_at: new Date() }).where('member_id', '=', ana).execute()
    await arrive('No, she has a hockey tournament that weekend')
    expect((await answers())[ana]).toBe('no')
    const last = await t.db.selectFrom('thread_message').select('body').orderBy('id', 'desc').executeTakeFirstOrThrow()
    expect(last.body).toBe('No, she has a hockey tournament that weekend')
  })
  it('does not record answers once sign-ups are closed', async () => {
    await t.db.updateTable('sms_ask').set({ state: 'asked', asked_at: new Date() }).where('member_id', '=', ana).execute()
    await t.db.updateTable('event').set({ signups_open: false }).where('id', '=', camp).execute()
    await arrive('yes')
    expect((await answers())[ana]).toBe('no')
    expect(sent.at(-1)).toBe('Sign-ups for Winter Camp are closed. Please ask a Scouter.')
    await t.db.updateTable('event').set({ signups_open: true }).where('id', '=', camp).execute()
  })
  it('keeps an unanswered invitation waiting behind a newer one', async () => {
    const hike = (await t.db.insertInto('event').values({ title: 'Hike', starts_at: new Date(Date.now() + 7 * 86400_000), signups_open: true }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.deleteFrom('event_signup').execute()
    const invite = async (event: number, text: string) => { await t.as('admin@example.com', 'POST', '/api/messages', { subject: text, body: text, smsText: text, urgent: false, inviteEventId: event, audience: { kind: 'members', memberIds: [ana, ben] } }); await t.app.sending }
    await invite(camp, 'Camp!')
    await invite(hike, 'Hike!')
    expect(sent.at(-1)).toMatch(/^Hike!\n\nIs Ana coming to Hike /)
    const from = sent.length
    for (const reply of ['yes', 'no', 'maybe', 'yes']) await arrive(reply)
    expect(sent.slice(from).map((s) => s.replace(/ \([^)]*\)/g, ''))).toEqual([
      'Got it: Ana is going to Hike. Is Ben coming to Hike? Reply YES, NO or MAYBE.',
      'Got it: Ben is not going to Hike. Is Ana coming to Winter Camp? Reply YES, NO or MAYBE.',
      'Got it: Ana is a maybe for Winter Camp. Is Ben coming to Winter Camp? Reply YES, NO or MAYBE.',
      'Got it: Ben is going to Winter Camp.',
    ])
    expect(await answers()).toEqual({ [ana]: 'maybe', [ben]: 'yes' })
  })
  it('turns texts off for someone who replies STOP', async () => {
    await arrive('STOP')
    const p = await t.db.selectFrom('contact_preference').select(['sms', 'consent_at']).where('email', '=', 'mum@example.com').executeTakeFirstOrThrow()
    expect(p).toEqual({ sms: 'none', consent_at: null })
    expect((await t.db.selectFrom('thread').select('id').execute()).length).toBe(2)
  })
  it('does not ask the queue when texts are off', async () => {
    await t.db.updateTable('sending_plan').set({ sms_audience: 'off' }).execute()
    expect(await listenOnce(t.db, t.seal, 'off', fake, 0)).toBe(-1)
  })
})

import { placeOf } from '../src/import/events.js'
describe('a place from ScoutsTracker', () => {
  it('reads as the name, with the room or address after it', () => {
    expect(placeOf('Main Hall~%~St. Dunstan\'s Church')).toBe('St. Dunstan\'s Church (Main Hall)')
    expect(placeOf('~%~Blue Springs')).toBe('Blue Springs')
    expect(placeOf('5 Some Blvd;~%~The School')).toBe('The School (5 Some Blvd)')
    expect(placeOf(' Plain place ')).toBe('Plain place')
  })
})

describe('an invitation to an event for adults', () => {
  it('asks the adult about themself, once, and answers for their own record', async () => {
    const earth = (await t.db.insertInto('event').values({ title: 'Earth Day', starts_at: new Date(Date.now() + 9 * 86400_000), signups_open: true, adults_only: true }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.updateTable('sms_ask').set({ state: 'dropped' }).execute()
    await t.db.updateTable('sending_plan').set({ sms_audience: 'everyone' }).execute()
    await t.as('mum@example.com', 'PUT', '/api/contact', { sms: 'all', phone: '905 555 0123', quiet: false })
    const r = await t.as('admin@example.com', 'POST', '/api/messages', { subject: 'Earth Day', body: 'Come and help.', smsText: 'Earth Day needs adults.', urgent: false, inviteEventId: earth, audience: { kind: 'members', memberIds: [ana, ben] } })
    expect(r.statusCode).toBe(201)
    await t.app.sending
    expect(sent.at(-1)).toMatch(/^Earth Day needs adults\.\n\nAre you coming to Earth Day \(.+\)\? Reply YES, NO or MAYBE\.$/)
    expect(await t.db.selectFrom('sms_ask').select(['self', 'member_id']).where('event_id', '=', earth).execute()).toEqual([{ self: true, member_id: null }])
    await arrive('Yes')
    await t.app.sending
    expect(sent.at(-1)).toBe('Got it: you are going to Earth Day.')
    const mum = (await t.db.selectFrom('person').select('member_id').where('email', '=', 'mum@example.com').executeTakeFirstOrThrow()).member_id
    expect(mum).not.toBeNull()
    expect(await t.db.selectFrom('event_signup').select(['member_id', 'answer']).where('event_id', '=', earth).execute()).toEqual([{ member_id: mum, answer: 'yes' }])
    expect((await t.db.selectFrom('member').select('kind').where('id', '=', mum!).executeTakeFirstOrThrow()).kind).toBe('parent')
  })
})
describe('a text that cannot be handled', () => {
  // The queue as Amazon keeps it: what was not taken off is handed over again, with a count.
  let held: { from: string; body: string; id: string; tries: number }[] = []
  const queue = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String((init?.headers as Record<string, string>)?.['x-amz-target'] ?? '')
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, string>
    if (target === 'AmazonSQS.ReceiveMessage') {
      for (const h of held) h.tries++
      return new Response(JSON.stringify({ Messages: held.map((w) => ({ MessageId: w.id, ReceiptHandle: `h-${w.id}`, Attributes: { ApproximateReceiveCount: String(w.tries) }, Body: JSON.stringify({ originationNumber: w.from, messageBody: w.body, inboundMessageId: w.id }) })) }), { status: 200 })
    }
    if (target === 'AmazonSQS.DeleteMessage') { held = held.filter((w) => `h-${w.id}` !== body.ReceiptHandle); return new Response('{}', { status: 200 }) }
    return fake(url, init)
  }) as typeof fetch
  const inbox = async (text: string) => (await t.db.selectFrom('thread_message').select('id').where('body', '=', text).execute()).length
  const audits = async () => (await t.db.selectFrom('audit').select('detail').where('action', '=', 'text not handled').execute()).length
  const breaks = async (on: boolean) => { await sql`delete from test_break`.execute(t.db); if (on) await sql`insert into test_break values (true)`.execute(t.db) }
  beforeAll(async () => {
    // Handling a marked text throws part-way, after it has been noted as seen, while the switch is on.
    await sql`create table test_break (held boolean)`.execute(t.db)
    await sql`create function test_break_text() returns trigger language plpgsql as $$ begin if new.body like 'BREAK%' and exists (select 1 from test_break) then raise exception 'handling broke'; end if; return new; end $$`.execute(t.db)
    await sql`create trigger test_break_text before insert on thread_message for each row execute function test_break_text()`.execute(t.db)
  })

  it('does not hold up the texts behind it, and is read afresh when it comes again', async () => {
    await breaks(true)
    held = [{ from: MUM, body: 'BREAK this is a longer note for the Scouters', id: 'bad-1', tries: 0 }, { from: MUM, body: 'A second note for the Scouters please', id: 'good-1', tries: 0 }]
    await expect(listenOnce(t.db, t.seal, 'off', queue, 0)).rejects.toThrow('handling broke')
    expect(held.map((h) => h.id)).toEqual(['bad-1'])
    expect(await inbox('A second note for the Scouters please')).toBe(1)
    expect(await t.db.selectFrom('wire').select('id').where('provider_id', '=', 'bad-1').execute()).toEqual([])
    await breaks(false)
    expect(await listenOnce(t.db, t.seal, 'off', queue, 0)).toBe(1)
    expect(held).toEqual([])
    expect(await inbox('BREAK this is a longer note for the Scouters')).toBe(1)
    expect(await audits()).toBe(0)
  })
  it('is taken off the queue after five tries, and noted', async () => {
    await breaks(true)
    held = [{ from: MUM, body: 'BREAK and this one never gets through', id: 'bad-2', tries: 0 }]
    for (let n = 1; n <= 4; n++) {
      await expect(listenOnce(t.db, t.seal, 'off', queue, 0)).rejects.toThrow('handling broke')
      expect(held.length).toBe(1)
    }
    await expect(listenOnce(t.db, t.seal, 'off', queue, 0)).rejects.toThrow('handling broke')
    expect(held).toEqual([])
    expect(await audits()).toBe(1)
    await breaks(false)
  })
})
